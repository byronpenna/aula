import { Amplify } from "aws-amplify";
import {
  confirmResetPassword,
  confirmSignIn,
  fetchAuthSession,
  resetPassword,
  signIn,
  signOut,
  type SignInOutput,
} from "aws-amplify/auth";
import { cognitoUserPoolsTokenProvider } from "aws-amplify/auth/cognito";
import { sessionStorage } from "aws-amplify/utils";

// Login de Cognito con formulario propio (sección 6/17 de la arquitectura): la SPA
// habla directo con el User Pool vía SRP (Amplify Auth), sin redirigir al Hosted
// UI. La contraseña nunca sale del navegador en claro: SRP solo envía pruebas
// derivadas de ella.
//
// El access token que entrega InitiateAuth solo trae el scope
// `aws.cognito.signin.user.admin`; el trigger pre token generation del User Pool
// (infra/lib/identity-stack.ts) le agrega `school-api/access`, que es lo que la
// API exige (core/security.py). Sin ese trigger, /me respondería 401.
//
// Tokens en sessionStorage, no localStorage: sobreviven a un F5 pero se limpian al
// cerrar la pestaña (mismo criterio que lib/session.ts).
const authority = import.meta.env.VITE_COGNITO_AUTHORITY;
const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID;
// El authority es https://cognito-idp.<region>.amazonaws.com/<user-pool-id>; se
// deriva de ahí para no exigir otra variable de entorno en el build de Amplify.
const userPoolId = authority?.split("/").filter(Boolean).pop();

export const isCognitoConfigured = Boolean(userPoolId && clientId);

if (isCognitoConfigured) {
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: userPoolId!,
        userPoolClientId: clientId!,
        loginWith: { username: true, email: true },
      },
    },
  });
  cognitoUserPoolsTokenProvider.setKeyValueStorage(sessionStorage);
}

/** Lo que falta para completar el inicio de sesión. */
export type CognitoStep =
  | { kind: "done" }
  | { kind: "newPassword" }
  | { kind: "mfaCode"; destination?: string }
  | { kind: "unsupported" };

export interface CognitoSession {
  accessToken: string;
  expiresAt: number | null;
}

function toStep(output: SignInOutput): CognitoStep {
  const { nextStep } = output;
  switch (nextStep.signInStep) {
    case "DONE":
      return { kind: "done" };
    case "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED":
      return { kind: "newPassword" };
    case "CONFIRM_SIGN_IN_WITH_TOTP_CODE":
      return { kind: "mfaCode" };
    case "CONFIRM_SIGN_IN_WITH_SMS_CODE":
    case "CONFIRM_SIGN_IN_WITH_EMAIL_CODE":
      return {
        kind: "mfaCode",
        destination: nextStep.codeDeliveryDetails?.destination,
      };
    default:
      return { kind: "unsupported" };
  }
}

export async function cognitoSignIn(username: string, password: string): Promise<CognitoStep> {
  // Una sesión vieja en la pestaña (otro usuario, token vencido) hace que signIn
  // falle con UserAlreadyAuthenticatedException; se descarta antes.
  await signOut().catch(() => undefined);
  return toStep(await signIn({ username: username.trim(), password }));
}

/** Responde al paso pendiente: la contraseña nueva o el código MFA. */
export async function cognitoConfirm(response: string): Promise<CognitoStep> {
  return toStep(await confirmSignIn({ challengeResponse: response }));
}

/** Tokens vigentes (Amplify los renueva con el refresh token si hace falta). */
export async function getCognitoSession(): Promise<CognitoSession | null> {
  try {
    const { tokens } = await fetchAuthSession();
    if (!tokens?.accessToken) return null;
    const exp = tokens.accessToken.payload.exp;
    return {
      accessToken: tokens.accessToken.toString(),
      expiresAt: typeof exp === "number" ? exp * 1000 : null,
    };
  } catch {
    return null;
  }
}

export async function cognitoSignOut(): Promise<void> {
  await signOut().catch(() => undefined);
}

/** Envía el código de recuperación; devuelve a dónde llegó (correo enmascarado). */
export async function requestPasswordReset(username: string): Promise<string | undefined> {
  const output = await resetPassword({ username: username.trim() });
  return output.nextStep.codeDeliveryDetails?.destination;
}

export async function confirmPasswordReset(
  username: string,
  code: string,
  newPassword: string,
): Promise<void> {
  await confirmResetPassword({
    username: username.trim(),
    confirmationCode: code.trim(),
    newPassword,
  });
}

/** Mensaje en español para los errores de Cognito que puede ver un usuario. */
export function describeCognitoError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : "";
  switch (name) {
    case "NotAuthorizedException":
      if (/attempts exceeded/i.test(message)) {
        return "Demasiados intentos fallidos. Espera unos minutos e inténtalo de nuevo.";
      }
      if (/temporary password has expired/i.test(message)) {
        return "Tu contraseña temporal venció. Pide al colegio que te genere una nueva.";
      }
      return "Usuario o contraseña incorrectos.";
    case "UserNotFoundException":
      return "Usuario o contraseña incorrectos.";
    case "PasswordResetRequiredException":
      return "Debes restablecer tu contraseña. Usa «¿Olvidaste tu contraseña?».";
    case "InvalidPasswordException":
      return "La contraseña debe tener al menos 12 caracteres, con mayúscula, minúscula y número.";
    case "CodeMismatchException":
      return "El código no es correcto.";
    case "ExpiredCodeException":
      return "El código venció. Pide uno nuevo.";
    case "LimitExceededException":
    case "TooManyRequestsException":
      return "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";
    case "InvalidParameterException":
      if (/no registered\/verified email/i.test(message)) {
        return "Tu cuenta no tiene un correo registrado. Pide al colegio que restablezca tu contraseña.";
      }
      return "Revisa los datos ingresados.";
    case "EmptySignInUsername":
    case "EmptyResetPasswordUsername":
      return "Ingresa tu usuario o correo.";
    case "EmptySignInPassword":
      return "Ingresa tu contraseña.";
    case "NetworkError":
      return "No hay conexión. Revisa tu internet e inténtalo de nuevo.";
    default:
      return "No se pudo iniciar sesión. Inténtalo de nuevo.";
  }
}
