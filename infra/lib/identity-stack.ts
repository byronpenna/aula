import * as cdk from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import { Construct } from "constructs";

export interface IdentityStackProps extends cdk.StackProps {
  environmentName: string;
  /** Callback/logout URLs del cliente SPA para el flujo Authorization Code + PKCE
   * (sección 6/17). Placeholder hasta conocer el dominio real del frontend
   * (Amplify); actualizar y redeployar cuando el frontend implemente /callback. */
  callbackUrls?: string[];
  logoutUrls?: string[];
  /** Callback/logout URLs del área administrativa de apps/public_web (mismo User
   * Pool y scope que el SPA de aula virtual; cliente propio para poder rotar o
   * deshabilitar uno sin afectar al otro). Placeholder hasta desplegar public_web
   * en Amplify — ver docs/adr/0002-frontend-amplify.md. */
  publicWebCallbackUrls?: string[];
  publicWebLogoutUrls?: string[];
}

/**
 * Cognito User Pool (sección 6). Registro público prohibido (altas administradas);
 * cliente de SPA sin secret; resource server con scope `school-api/access` exigido
 * por el JWT authorizer de HTTP API y revalidado por el backend ([S1]). Dominio
 * Hosted UI necesario para que el cliente SPA pueda completar Authorization Code
 * + PKCE (sección 17): sin `addDomain`, no existe endpoint /oauth2/authorize.
 */
export class IdentityStack extends cdk.Stack {
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;
  public readonly publicWebAdminClient: cognito.UserPoolClient;
  public readonly userPoolDomain: cognito.UserPoolDomain;

  constructor(scope: Construct, id: string, props: IdentityStackProps) {
    super(scope, id, props);

    const callbackUrls = props.callbackUrls ?? ["https://aula.example.local/callback"];
    const logoutUrls = props.logoutUrls ?? ["https://aula.example.local/logout"];

    this.userPool = new cognito.UserPool(this, "UserPool", {
      userPoolName: `aula-${props.environmentName}`,
      selfSignUpEnabled: false, // Altas e invitaciones administradas (sección 6).
      signInAliases: { username: true, email: true },
      standardAttributes: {
        email: { required: false, mutable: true },
      },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
      },
      removalPolicy:
        props.environmentName === "prod" ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      // MFA obligatorio para personal con privilegios es meta de producción
      // (sección 6, 21): se habilita explícitamente antes de altas reales, no aquí.
      mfa: cognito.Mfa.OPTIONAL,
    });

    const accessScope = new cognito.ResourceServerScope({
      scopeName: "access",
      scopeDescription: "Acceso a la API",
    });
    const resourceServer = this.userPool.addResourceServer("ApiResourceServer", {
      identifier: "school-api",
      scopes: [accessScope],
    });

    // apps/web inicia sesión con formulario propio (SRP vía Amplify, sin Hosted
    // UI). Los access tokens de InitiateAuth solo traen el scope
    // `aws.cognito.signin.user.admin`, pero la API exige `school-api/access`
    // (core/security.py), así que este trigger se lo agrega. La personalización del
    // access token requiere el evento V2_0 y el plan Essentials del User Pool. Los
    // tokens del Hosted UI (public_web) ya lo traen y no se tocan.
    const preTokenGeneration = new lambda.Function(this, "PreTokenGenerationFunction", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "index.handler",
      timeout: cdk.Duration.seconds(5),
      memorySize: 128,
      logRetention: logs.RetentionDays.ONE_MONTH,
      code: lambda.Code.fromInline(`
const API_SCOPE = "school-api/access";
exports.handler = async (event) => {
  const requested = (event.request && event.request.scopes) || [];
  if (!requested.includes(API_SCOPE)) {
    event.response = {
      claimsAndScopeOverrideDetails: {
        accessTokenGeneration: { scopesToAdd: [API_SCOPE] },
      },
    };
  }
  return event;
};
`),
    });
    this.userPool.addTrigger(
      cognito.UserPoolOperation.PRE_TOKEN_GENERATION_CONFIG,
      preTokenGeneration,
      cognito.LambdaVersion.V2_0,
    );

    this.userPoolClient = this.userPool.addClient("SpaClient", {
      generateSecret: false, // Cliente público de SPA (sección 6).
      authFlows: { userSrp: true },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.resourceServer(resourceServer, accessScope)],
        callbackUrls,
        logoutUrls,
      },
      preventUserExistenceErrors: true,
    });

    // Cliente propio del área admin de public_web (sección 7 de
    // apps/public_web/AGENTS admin): mismo pool/scope que SpaClient, callback/logout
    // distintos porque es otro origen (dominio de public_web, no el de aula.web).
    this.publicWebAdminClient = this.userPool.addClient("PublicWebAdminClient", {
      generateSecret: false,
      authFlows: { userSrp: true },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.resourceServer(resourceServer, accessScope)],
        callbackUrls: props.publicWebCallbackUrls ?? ["https://public-web.example.local/admin/callback"],
        logoutUrls: props.publicWebLogoutUrls ?? ["https://public-web.example.local/admin"],
      },
      preventUserExistenceErrors: true,
    });

    // Prefijo fijo (incluye el account id) en vez de derivarlo de `this.account`:
    // los stacks son "environment-agnostic" por diseño (bin/aula.ts) y `cdk synth`
    // en CI corre sin AULA_CDK_ENV=1, donde `this.account` es un token sin resolver
    // que rompería la validación de formato del dominio Cognito.
    this.userPoolDomain = this.userPool.addDomain("HostedUiDomain", {
      cognitoDomain: { domainPrefix: `aula-${props.environmentName}-861418247819` },
    });

    new cdk.CfnOutput(this, "UserPoolId", { value: this.userPool.userPoolId });
    new cdk.CfnOutput(this, "UserPoolClientId", { value: this.userPoolClient.userPoolClientId });
    new cdk.CfnOutput(this, "PublicWebAdminClientId", {
      value: this.publicWebAdminClient.userPoolClientId,
    });
    new cdk.CfnOutput(this, "HostedUiDomainUrl", { value: this.userPoolDomain.baseUrl() });
  }
}
