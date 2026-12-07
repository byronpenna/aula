#!/usr/bin/env node
import "source-map-support/register";
import * as cdk from "aws-cdk-lib";
import { NetworkStack } from "../lib/network-stack";
import { DataStack } from "../lib/data-stack";
import { IdentityStack } from "../lib/identity-stack";
import { AsyncStack } from "../lib/async-stack";
import { ApiStack } from "../lib/api-stack";
import { FrontendStack } from "../lib/frontend-stack";
import { ObservabilityStack } from "../lib/observability-stack";

/**
 * Entrada de CDK (sección 16). Deliberadamente NO fija `env: { account, region }`
 * a partir de `CDK_DEFAULT_ACCOUNT`/`CDK_DEFAULT_REGION`: el propio CLI de `cdk`
 * puebla esas variables automáticamente desde las credenciales AWS ambiente de la
 * máquina (el perfil `default`, si existe), aunque este proyecto no tenga cuenta
 * propia configurada — usarlas sin querer haría que `cdk synth` intente resolver
 * AZs contra una cuenta ajena. Se requiere el opt-in explícito `AULA_CDK_ENV=1`
 * (además de las variables de cuenta/región) para fijar un entorno real, típicamente
 * solo al hacer `cdk deploy` con el perfil dedicado de
 * docs/runbooks/aws-profile-setup.md. Sin ese opt-in, los stacks quedan
 * "environment-agnostic" y `cdk synth` no debería necesitar ninguna credencial.
 */

const app = new cdk.App();

const environmentName = app.node.tryGetContext("environmentName") ?? "dev";
const env =
  process.env.AULA_CDK_ENV === "1" && process.env.CDK_DEFAULT_ACCOUNT && process.env.CDK_DEFAULT_REGION
    ? { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION }
    : undefined;

const tags = { project: "aula-virtual", environment: environmentName };
const stackProps: cdk.StackProps = { env, tags };
const prefix = `Aula-${environmentName}`;

const network = new NetworkStack(app, `${prefix}-Network`, stackProps);

const data = new DataStack(app, `${prefix}-Data`, {
  ...stackProps,
  vpc: network.vpc,
  appSecurityGroup: network.appSecurityGroup,
  migrationRunnerSecurityGroup: network.migrationRunnerSecurityGroup,
  environmentName,
});

const identity = new IdentityStack(app, `${prefix}-Identity`, {
  ...stackProps,
  environmentName,
  // Dominio real del frontend en Amplify Hosting (docs/adr/0002-frontend-amplify.md),
  // mismo valor que allowedOrigins en ApiStack más abajo. Actualizar aquí y
  // redeployar si se agrega un dominio propio o el frontend define otra ruta
  // de callback distinta a /callback.
  callbackUrls: [
    "https://admin.colegiocoronelfranciscolinares.com/callback",
    "https://main.dy880wnmeoiy1.amplifyapp.com/callback",
    // Desarrollo local (npm run dev en apps/web) contra Cognito y la API de dev.
    "http://localhost:5173/callback",
  ],
  logoutUrls: [
    "https://admin.colegiocoronelfranciscolinares.com/",
    "https://main.dy880wnmeoiy1.amplifyapp.com/",
    "http://localhost:5173/",
  ],
});

const asyncStack = new AsyncStack(app, `${prefix}-Async`, {
  ...stackProps,
  vpc: network.vpc,
  environmentName,
});

const api = new ApiStack(app, `${prefix}-Api`, {
  ...stackProps,
  vpc: network.vpc,
  appSecurityGroup: network.appSecurityGroup,
  migrationRunnerSecurityGroup: network.migrationRunnerSecurityGroup,
  dbEndpoint: data.dbEndpoint,
  dbSecret: data.databaseSecret,
  userPool: identity.userPool,
  userPoolClient: identity.userPoolClient,
  filesBucketName: `aula-files-${environmentName}`,
  queueUrl: asyncStack.notificationsQueue.queueUrl,
  environmentName,
  // Dominio real del frontend en Amplify Hosting (docs/adr/0002-frontend-amplify.md).
  // Actualizar aquí y redeployar si se agrega un dominio propio más adelante.
  // localhost va al final: APP_BASE_URL (links de los correos) usa el primero.
  allowedOrigins: [
    "https://admin.colegiocoronelfranciscolinares.com",
    "https://main.dy880wnmeoiy1.amplifyapp.com",
    "http://localhost:5173",
  ],
  // Remitente de invitaciones (identity/mailer.py). El dominio está verificado
  // en SES (us-east-1) con Easy DKIM; los CNAME de DKIM y el TXT de DMARC viven
  // en la zona de Route53 del dominio, fuera de CDK (igual que los registros de
  // Amplify). Mientras la cuenta siga en el sandbox de SES solo se puede enviar
  // a direcciones verificadas — pedir acceso de producción para invitar a
  // cualquier usuario.
  sesFromEmail: "no-reply@colegiocoronelfranciscolinares.com",
  // OAuth client de Google Calendar, proyecto GCP "colegio-francisco-linares"
  // (no es secreto, viaja igual en la URL de autorización que arma el backend).
  // El Client Secret correspondiente se carga aparte en Secrets Manager con
  // `aws secretsmanager put-secret-value --secret-id aula/<env>/google` (ver
  // GoogleSecret en api-stack.ts) — nunca en texto plano en este archivo. El
  // Authorized redirect URI (`<HttpApiUrl del output>/oauth/google/callback`)
  // debe agregarse en https://console.cloud.google.com/ tras el primer deploy,
  // cuando se conozca el dominio real.
  googleClientId: "768556872916-inbgo6la1jchdruh5kn9bd67ol16vgd3.apps.googleusercontent.com",
});

const frontend = new FrontendStack(app, `${prefix}-Frontend`, {
  ...stackProps,
  environmentName,
});

new ObservabilityStack(app, `${prefix}-Observability`, {
  ...stackProps,
  apiFunction: api.apiFunction,
  dispatcherFunction: asyncStack.dispatcherFunction,
  dlq: asyncStack.deadLetterQueue,
  environmentName,
});

void data;
void frontend;
