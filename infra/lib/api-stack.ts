import * as path from "path";
import * as cdk from "aws-cdk-lib";
import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";
import { HttpJwtAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";

/**
 * Empaqueta apps/api con Docker (pip install del propio paquete, que arrastra sus
 * dependencias vía pyproject.toml/hatchling) — reemplaza el placeholder inline.
 * Requiere Docker disponible en la máquina/CI que corra `cdk synth`/`deploy`.
 */
const API_SOURCE_DIR = path.join(__dirname, "..", "..", "apps", "api");

function buildApiCodeAsset(): lambda.Code {
  return lambda.Code.fromAsset(API_SOURCE_DIR, {
    bundling: {
      image: lambda.Runtime.PYTHON_3_12.bundlingImage,
      // Fijo explícitamente arm64: debe coincidir con `architecture` del Lambda
      // (ver ApiFunction más abajo). Sin esto, el bundling usa la arquitectura de
      // la máquina que corre `cdk deploy`, y un host x86_64 produciría binarios
      // incompatibles con un Lambda declarado ARM_64 (o viceversa).
      platform: "linux/arm64",
      command: [
        "bash",
        "-c",
        [
          "pip install --no-cache-dir . -t /asset-output",
          // alembic/ (nuestras migraciones) y alembic.ini no son parte del paquete
          // `app` instalable; se copian aparte para que MigrationRunnerFunction
          // pueda invocar Alembic contra la RDS real. Se renombra el destino a
          // db_migrations/: `pip install` ya puso el PAQUETE `alembic` (la
          // librería) en /asset-output/alembic, y copiar nuestra carpeta con el
          // mismo nombre encima anidaba env.py un nivel de más en vez de
          // reemplazarlo (bug encontrado al probar el runner de migraciones).
          "cp -r alembic /asset-output/db_migrations",
          "cp alembic.ini /asset-output/alembic.ini",
          // Quita metadata de compilación que no aporta en runtime (reduce tamaño).
          "find /asset-output -type d -name '__pycache__' -exec rm -rf {} + 2>/dev/null || true",
        ].join(" && "),
      ],
    },
  });
}

export interface ApiStackProps extends cdk.StackProps {
  vpc: ec2.IVpc;
  appSecurityGroup: ec2.ISecurityGroup;
  migrationRunnerSecurityGroup: ec2.ISecurityGroup;
  /** Host de Postgres (RDS Proxy o la instancia directa, ver DataStack.useProxy).
   * Viaja en DB_PROXY_ENDPOINT por compatibilidad con app/core/config.py. */
  dbEndpoint: string;
  dbSecret: secretsmanager.ISecret;
  userPool: cognito.UserPool;
  userPoolClient: cognito.UserPoolClient;
  filesBucketName: string;
  queueUrl: string;
  environmentName: string;
  /** Orígenes permitidos para CORS (gateway + FastAPI). Placeholder hasta conocer
   * el dominio real del frontend (Amplify); actualizar y redeployar cuando se
   * tenga (sección 5: "CORS limitado a orígenes configurados"). */
  allowedOrigins?: string[];
  /** Remitente de invitaciones por correo (identity/mailer.py). Sin definir (el
   * caso hoy: ningún entorno tiene una identidad verificada en SES todavía), no
   * se otorga ningún permiso `ses:*` y el Lambda arranca con MAIL_FROM_ADDRESS
   * vacío — create_user vuelve a mostrar la contraseña en el formulario en vez
   * de enviarla por correo. Definir aquí solo después de verificar esta misma
   * dirección (o su dominio) en SES; de lo contrario el envío fallará en
   * runtime con un error de SES, no en el deploy. */
  sesFromEmail?: string;
  /** Llave pública de Wompi (módulo "libros"): no es secreta (va al navegador
   * en el checkout), por eso es una variable de entorno simple, igual que
   * COGNITO_CLIENT_ID. Sin definir (el caso hoy, sin credenciales todavía),
   * el Lambda arranca con WOMPI_PUBLIC_KEY vacío y la compra en línea queda
   * deshabilitada (books/service.py::start_wompi_purchase) — la colecturía
   * manual sigue funcionando igual. */
  wompiPublicKey?: string;
  /** Client ID de OAuth de Google (sincronizar calendario de curso): no es
   * secreto (viaja igual en la URL de autorización que arma el backend y es
   * visible en la consola de Google Cloud de cualquier colaborador del
   * proyecto), por eso es una variable de entorno simple, igual que
   * `wompiPublicKey`. Sin definir (el caso hoy, sin credenciales todavía), el
   * Lambda arranca con GOOGLE_CLIENT_ID vacío y
   * calendar_sync/service.py::_require_google_configured mantiene la función
   * deshabilitada con un mensaje claro. */
  googleClientId?: string;
}

/**
 * HTTP API + Lambda FastAPI/Mangum (sección 4). El código de apps/api se empaqueta
 * con Docker bundling (`buildApiCodeAsset`) — requiere Docker disponible donde se
 * corra `cdk synth`/`deploy`. Memoria inicial 1024 MB y timeout 25s (sección 4) son
 * valores a ajustar tras medir, no cifras definitivas. Concurrencia reservada
 * deshabilitada por ahora (ver nota en el constructor): la cuota de la cuenta no
 * la soporta todavía.
 */
export class ApiStack extends cdk.Stack {
  public readonly apiFunction: lambda.Function;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const allowedOrigins = props.allowedOrigins ?? ["https://aula.example.local"];

    const filesBucket = new s3.Bucket(this, "FilesBucket", {
      bucketName: props.filesBucketName,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      removalPolicy:
        props.environmentName === "prod" ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      lifecycleRules: [{ abortIncompleteMultipartUploadAfter: cdk.Duration.days(1) }],
    });

    // Llaves sensibles de Wompi (módulo "libros"): secreto propio en vez de un
    // valor hardcodeado, mismo criterio que el secreto de DB (sección 4) —
    // aunque hoy no haya credenciales reales, así el valor se actualiza en
    // Secrets Manager sin redeploy cuando lleguen. Placeholder vacío: con un
    // JSON "{}" los tres campos quedan en None en Settings (ver
    // core/config.py::_resolve_wompi_secrets) y la compra online queda
    // deshabilitada hasta reemplazarlo manualmente (aws secretsmanager
    // put-secret-value) con `private_key`/`integrity_secret`/`events_key`.
    const wompiSecret = new secretsmanager.Secret(this, "WompiSecret", {
      secretName: `aula/${props.environmentName}/wompi`,
      description: "Credenciales de Wompi (libros): private_key, integrity_secret, events_key.",
      secretStringValue: cdk.SecretValue.unsafePlainText("{}"),
    });

    // Igual patrón que wompiSecret: placeholder vacío hasta reemplazarlo
    // manualmente (aws secretsmanager put-secret-value) con `client_secret` (del
    // OAuth client creado en https://console.cloud.google.com/) y
    // `token_encryption_key` (llave Fernet para cifrar access/refresh tokens en
    // `google_calendar_connections`, ver core/config.py::_resolve_google_secrets).
    // Con "{}" ambos campos quedan en None/el valor de desarrollo fijo en
    // Settings y la sincronización con Google Calendar queda deshabilitada.
    const googleSecret = new secretsmanager.Secret(this, "GoogleSecret", {
      secretName: `aula/${props.environmentName}/google`,
      description: "Credenciales de Google Calendar: client_secret, token_encryption_key.",
      secretStringValue: cdk.SecretValue.unsafePlainText("{}"),
    });

    // Llave de la API de Anthropic (asistente de IA de la reportería,
    // reports/assistant.py). Igual patrón que wompiSecret: placeholder vacío
    // hasta reemplazarlo manualmente con `{"api_key": "sk-ant-..."}` (llave
    // creada en https://platform.claude.com/ → API keys). Con "{}" el asistente
    // responde 503 "no configurado" y el resto de la reportería no cambia.
    const anthropicSecret = new secretsmanager.Secret(this, "AnthropicSecret", {
      secretName: `aula/${props.environmentName}/anthropic`,
      description: "Llave de la API de Anthropic (asistente de reportería): api_key.",
      secretStringValue: cdk.SecretValue.unsafePlainText("{}"),
    });

    const apiLogGroup = new logs.LogGroup(this, "ApiLogGroup", {
      retention:
        props.environmentName === "prod" ? logs.RetentionDays.ONE_MONTH : logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    this.apiFunction = new lambda.Function(this, "ApiFunction", {
      runtime: lambda.Runtime.PYTHON_3_12,
      // El bundling con Docker corre en la arquitectura nativa de la máquina que
      // ejecuta `cdk deploy` (Graviton/arm64 en este caso); debe coincidir con la
      // arquitectura declarada aquí o los binarios compilados (pydantic_core,
      // psycopg-binary, etc.) fallan al importar en runtime.
      architecture: lambda.Architecture.ARM_64,
      handler: "app.handler.handler",
      code: buildApiCodeAsset(),
      timeout: cdk.Duration.seconds(25),
      memorySize: 1024,
      // Sin reservedConcurrentExecutions: la cuota total de Lambda de esta cuenta
      // (nueva) es más baja que lo asumido en la sección 4; ver nota equivalente
      // en async-stack.ts. Reintroducir cuando se confirme la cuota real.
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [props.appSecurityGroup],
      logGroup: apiLogGroup,
      environment: {
        APP_ENV: props.environmentName,
        DB_PROXY_ENDPOINT: props.dbEndpoint,
        DB_SECRET_ARN: props.dbSecret.secretArn,
        COGNITO_ISSUER: `https://cognito-idp.${this.region}.amazonaws.com/${props.userPool.userPoolId}`,
        COGNITO_CLIENT_ID: props.userPoolClient.userPoolClientId,
        // Distinto del issuer (una URL): lo piden las APIs de administración
        // (AdminCreateUser, sección 6/Fase 3 "altas administradas") que la
        // verificación de tokens no usa.
        COGNITO_USER_POOL_ID: props.userPool.userPoolId,
        FILES_BUCKET: filesBucket.bucketName,
        QUEUE_URL: props.queueUrl,
        LOCAL_AUTH_ENABLED: "false",
        ALLOWED_ORIGINS: JSON.stringify(allowedOrigins),
        // Vacío mientras no haya una identidad verificada en SES (ver
        // ApiStackProps.sesFromEmail); identity/mailer.py lee esto como "correo
        // de invitaciones deshabilitado" y create_user no intenta enviar nada.
        MAIL_FROM_ADDRESS: props.sesFromEmail ?? "",
        APP_BASE_URL: allowedOrigins[0],
        WOMPI_PUBLIC_KEY: props.wompiPublicKey ?? "",
        WOMPI_SECRET_ARN: wompiSecret.secretArn,
        GOOGLE_CLIENT_ID: props.googleClientId ?? "",
        GOOGLE_SECRET_ARN: googleSecret.secretArn,
        ANTHROPIC_SECRET_ARN: anthropicSecret.secretArn,
        // Placeholder hasta más abajo: el dominio real (httpApi.apiEndpoint) solo
        // se conoce después de crear el HttpApi, que a su vez necesita este
        // Lambda para su integración — se corrige con addEnvironment() una vez
        // creado httpApi (ver más abajo).
        GOOGLE_REDIRECT_URI: "",
      },
    });

    props.dbSecret.grantRead(this.apiFunction);
    filesBucket.grantReadWrite(this.apiFunction);
    wompiSecret.grantRead(this.apiFunction);
    googleSecret.grantRead(this.apiFunction);
    anthropicSecret.grantRead(this.apiFunction);
    // Alta administrada de usuarios (Fase 3): el único permiso Admin* que necesita
    // el backend hoy es crear la cuenta con una contraseña temporal ya definida en
    // el propio formulario (AdminCreateUser la acepta directamente, sin necesitar
    // AdminSetUserPassword aparte); activar/desactivar solo cambia la membresía
    // local, no toca Cognito (ver identity/service.py::set_membership_status).
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["cognito-idp:AdminCreateUser"],
        resources: [props.userPool.userPoolArn],
      }),
    );

    // Invitación por correo real (identity/mailer.py): solo se otorga si ya se
    // conoce el remitente, para no pedir un permiso IAM de una identidad que
    // SES todavía no tiene verificada (el security.test.ts de este repo también
    // rechaza cualquier política con Resource "*"). Acotado al ARN de esa
    // identidad exacta — ningún otro `ses:*` (no hace falta enviar como otra
    // dirección ni leer plantillas). Incluye también el ARN del dominio: si lo
    // verificado en SES es el dominio (no la dirección exacta), SES autoriza el
    // envío contra `identity/<dominio>` y sin ese ARN fallaría con AccessDenied.
    if (props.sesFromEmail) {
      const sesDomain = props.sesFromEmail.split("@")[1];
      this.apiFunction.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ["ses:SendEmail", "ses:SendRawEmail"],
          resources: [
            `arn:aws:ses:${this.region}:${this.account}:identity/${props.sesFromEmail}`,
            `arn:aws:ses:${this.region}:${this.account}:identity/${sesDomain}`,
          ],
        }),
      );
    }

    // Runner de migraciones (sección 18): sustituto serverless simple del runner
    // de CodeBuild en VPC mientras esa pieza no se implementa. Solo invocable
    // manualmente por un operador con `aws lambda invoke`; no se expone por HTTP
    // ni corre automáticamente en cada deploy (evita migrar sin supervisión).
    const migrationRunnerFunction = new lambda.Function(this, "MigrationRunnerFunction", {
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.ARM_64,
      handler: "app.ops.migration_runner.handler",
      code: buildApiCodeAsset(),
      timeout: cdk.Duration.minutes(5),
      memorySize: 512,
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [props.migrationRunnerSecurityGroup],
      environment: {
        APP_ENV: props.environmentName,
        DB_PROXY_ENDPOINT: props.dbEndpoint,
        DB_SECRET_ARN: props.dbSecret.secretArn,
        COGNITO_ISSUER: `https://cognito-idp.${this.region}.amazonaws.com/${props.userPool.userPoolId}`,
        COGNITO_CLIENT_ID: props.userPoolClient.userPoolClientId,
        LOCAL_AUTH_ENABLED: "false",
      },
    });
    props.dbSecret.grantRead(migrationRunnerFunction);

    const httpApi = new apigwv2.HttpApi(this, "HttpApi", {
      apiName: `aula-api-${props.environmentName}`,
      corsPreflight: {
        allowOrigins: allowedOrigins,
        allowMethods: [apigwv2.CorsHttpMethod.ANY],
        allowHeaders: ["authorization", "content-type", "x-school-id", "idempotency-key"],
      },
    });

    const authorizer = new HttpJwtAuthorizer(
      "CognitoAuthorizer",
      `https://cognito-idp.${this.region}.amazonaws.com/${props.userPool.userPoolId}`,
      {
        jwtAudience: [props.userPoolClient.userPoolClientId],
        identitySource: ["$request.header.Authorization"],
      },
    );

    const integration = new HttpLambdaIntegration("ApiIntegration", this.apiFunction);

    httpApi.addRoutes({
      path: "/api/v1/{proxy+}",
      // No incluir OPTIONS: con ANY, esta ruta (con authorizer) también capturaba
      // el preflight, y el JWT authorizer lo rechazaba con 401 (el navegador nunca
      // manda Authorization en el preflight) antes de que API Gateway pudiera
      // aplicar el manejo automático de CORS, que solo ocurre cuando no hay una
      // ruta explícita para OPTIONS. El navegador reporta ese 401 como error CORS.
      methods: [
        apigwv2.HttpMethod.GET,
        apigwv2.HttpMethod.POST,
        apigwv2.HttpMethod.PUT,
        apigwv2.HttpMethod.PATCH,
        apigwv2.HttpMethod.DELETE,
      ],
      integration,
      authorizer,
    });

    // Rutas de salud sin autorizador (sección 14): liveness/readiness livianos.
    httpApi.addRoutes({
      path: "/healthz",
      methods: [apigwv2.HttpMethod.GET],
      integration,
    });
    httpApi.addRoutes({
      path: "/readyz",
      methods: [apigwv2.HttpMethod.GET],
      integration,
    });

    // Contenido público de apps/public_site sin autorizador (sección 14): lectura
    // anónima para visitantes del sitio (p.ej. /public/news), separado a propósito
    // de /api/v1/{proxy+} que sí exige el JWT de Cognito. Solo GET: este prefijo es
    // de solo lectura, cualquier mutación vive bajo /api/v1/public-site/* protegida.
    httpApi.addRoutes({
      path: "/public/{proxy+}",
      methods: [apigwv2.HttpMethod.GET],
      integration,
    });

    // Formulario de matrícula que llenan las familias desde el enlace que les
    // manda el colegio (apps/api/app/modules/admissions/router.py). Única
    // excepción de escritura bajo /public: la autorización es el token del enlace
    // (secreto, revocable y con vencimiento), y lo enviado queda pendiente de
    // revisión por alguien con admissions:manage antes de valer como matrícula.
    httpApi.addRoutes({
      path: "/public/admissions/{token}",
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST],
      integration,
    });

    // Webhook de Wompi (módulo "libros") sin autorizador, mismo criterio que
    // /public/{proxy+}: lo llama el servidor de Wompi, no un usuario con token
    // de Cognito. La verificación real de que el request viene de Wompi es la
    // firma HMAC del cuerpo (books/service.py::handle_wompi_webhook), no la
    // red — API Gateway no puede exigir mTLS aquí sin más infra.
    httpApi.addRoutes({
      path: "/webhooks/{proxy+}",
      methods: [apigwv2.HttpMethod.POST],
      integration,
    });

    // Callback OAuth de Google (sincronizar calendario de curso) sin autorizador,
    // mismo criterio que el webhook de Wompi: lo invoca el navegador por una
    // redirección que arma Google (GET con `code`/`state` en la query), nunca un
    // cliente con JWT de Cognito propio. La verificación real es el `state` de un
    // solo uso guardado server-side (calendar_sync/service.py::complete_oauth_callback),
    // no la red.
    httpApi.addRoutes({
      path: "/oauth/{proxy+}",
      methods: [apigwv2.HttpMethod.GET],
      integration,
    });

    // Solo ahora se conoce el dominio real (el placeholder vacío puesto al crear
    // apiFunction más arriba, antes de que existiera httpApi, queda sobreescrito
    // aquí); debe coincidir con el "Authorized redirect URI" configurado en el
    // OAuth client de https://console.cloud.google.com/.
    this.apiFunction.addEnvironment(
      "GOOGLE_REDIRECT_URI",
      `${httpApi.apiEndpoint}/oauth/google/callback`,
    );

    new cdk.CfnOutput(this, "HttpApiUrl", { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, "FilesBucketName", { value: filesBucket.bucketName });
    new cdk.CfnOutput(this, "MigrationRunnerFunctionName", {
      value: migrationRunnerFunction.functionName,
    });
  }
}
