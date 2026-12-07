import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useNavigate } from "react-router-dom";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAuth } from "../context/AuthContext";
import { ApiError } from "../lib/apiClient";
import {
  confirmPasswordReset,
  describeCognitoError,
  requestPasswordReset,
  type CognitoStep,
} from "../lib/cognitoAuth";

const schema = z.object({
  username: z.string().min(1, "Ingresa tu usuario."),
  password: z.string().min(1, "Ingresa tu contraseña."),
});

type FormValues = z.infer<typeof schema>;

// Mismo logo/nombre que el header de AppShell.tsx: es lo primero que ve
// cualquier usuario, así que debe sentirse como la misma plataforma desde el
// primer segundo, no como una pantalla de login genérica sin marca.
function LoginBrandHeader() {
  return (
    <div className="mb-6 flex flex-col items-center text-center">
      <img
        src="/img/logo.jpg"
        alt="Colegio Linares"
        width={56}
        height={56}
        className="h-14 w-14 rounded-full object-cover shadow-sm"
      />
      <h1 className="mt-3 font-display text-xl font-bold text-brand-900">Colegio Linares</h1>
      <p className="text-sm text-brand-700">Aula Virtual</p>
    </div>
  );
}

export function LoginPage() {
  const { authMode, loginLocal } = useAuth();

  if (authMode === "cognito") {
    return <CognitoLoginForm />;
  }
  return <LocalLoginForm onLogin={loginLocal} />;
}

type CognitoView = "signIn" | "newPassword" | "mfa" | "forgot" | "forgotConfirm";

const inputClass =
  "focus-ring mb-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm";
const labelClass = "mb-1 mt-3 block text-sm font-medium text-slate-700";
const primaryButtonClass =
  "focus-ring mt-5 w-full rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60";
const linkButtonClass =
  "focus-ring mt-4 w-full rounded text-center text-sm text-brand-700 underline hover:text-brand-900";

// Login de Cognito con formulario propio (lib/cognitoAuth.ts): usuario o correo y
// contraseña; después, si Cognito lo pide, la contraseña nueva del primer ingreso
// (cuentas creadas con contraseña temporal) o el código MFA. También cubre
// "¿Olvidaste tu contraseña?", que antes resolvía el Hosted UI.
function CognitoLoginForm() {
  const { loginWithCognito, confirmCognitoStep } = useAuth();
  const navigate = useNavigate();
  const [view, setView] = useState<CognitoView>("signIn");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeDestination, setCodeDestination] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function goTo(next: CognitoView) {
    setError(null);
    setNotice(null);
    setCode("");
    setNewPassword("");
    setConfirmPassword("");
    setView(next);
  }

  function handleStep(step: CognitoStep) {
    if (step.kind === "done") {
      navigate("/", { replace: true });
    } else if (step.kind === "newPassword") {
      goTo("newPassword");
    } else if (step.kind === "mfaCode") {
      setCodeDestination(step.destination);
      goTo("mfa");
    } else {
      setError("Tu cuenta requiere un paso que esta pantalla no admite. Contacta al colegio.");
    }
  }

  // Envuelve cada envío: valida, muestra "cargando" y traduce errores de Cognito.
  async function run(action: () => Promise<void>) {
    setError(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      await action();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? "Iniciaste sesión, pero no se pudo cargar tu cuenta. Inténtalo de nuevo."
          : describeCognitoError(err),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  function newPasswordProblem(): string | null {
    if (newPassword.length < 12) return "La contraseña debe tener al menos 12 caracteres.";
    if (!/[a-z]/.test(newPassword) || !/[A-Z]/.test(newPassword) || !/\d/.test(newPassword)) {
      return "La contraseña debe tener mayúscula, minúscula y número.";
    }
    if (newPassword !== confirmPassword) return "Las contraseñas no coinciden.";
    return null;
  }

  function onSignIn(event: FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError("Ingresa tu usuario y tu contraseña.");
      return;
    }
    void run(async () => handleStep(await loginWithCognito(username, password)));
  }

  function onNewPassword(event: FormEvent) {
    event.preventDefault();
    const problem = newPasswordProblem();
    if (problem) {
      setError(problem);
      return;
    }
    void run(async () => handleStep(await confirmCognitoStep(newPassword)));
  }

  function onMfa(event: FormEvent) {
    event.preventDefault();
    if (!code.trim()) {
      setError("Ingresa el código.");
      return;
    }
    void run(async () => handleStep(await confirmCognitoStep(code.trim())));
  }

  function onForgot(event: FormEvent) {
    event.preventDefault();
    if (!username.trim()) {
      setError("Ingresa tu usuario o correo.");
      return;
    }
    void run(async () => {
      const destination = await requestPasswordReset(username);
      setCodeDestination(destination);
      goTo("forgotConfirm");
    });
  }

  function onForgotConfirm(event: FormEvent) {
    event.preventDefault();
    if (!code.trim()) {
      setError("Ingresa el código que te llegó por correo.");
      return;
    }
    const problem = newPasswordProblem();
    if (problem) {
      setError(problem);
      return;
    }
    void run(async () => {
      await confirmPasswordReset(username, code, newPassword);
      setPassword("");
      goTo("signIn");
      setNotice("Listo, ya puedes ingresar con tu nueva contraseña.");
    });
  }

  const newPasswordFields = (
    <>
      <label className={labelClass} htmlFor="new-password">
        Contraseña nueva
      </label>
      <input
        id="new-password"
        type="password"
        className={inputClass}
        autoComplete="new-password"
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
      />
      <p className="text-xs text-slate-500">
        Mínimo 12 caracteres, con mayúscula, minúscula y número.
      </p>
      <label className={labelClass} htmlFor="confirm-password">
        Repite la contraseña nueva
      </label>
      <input
        id="confirm-password"
        type="password"
        className={inputClass}
        autoComplete="new-password"
        value={confirmPassword}
        onChange={(e) => setConfirmPassword(e.target.value)}
      />
    </>
  );

  const messages = (
    <>
      {notice && (
        <p role="status" className="mt-3 text-sm text-emerald-700">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      )}
    </>
  );

  let content: ReactNode;
  if (view === "newPassword") {
    content = (
      <form onSubmit={onNewPassword} noValidate>
        <p className="mb-2 text-center text-sm text-slate-500">
          Es tu primer ingreso: crea una contraseña nueva para tu cuenta.
        </p>
        {newPasswordFields}
        {messages}
        <button type="submit" disabled={isSubmitting} className={primaryButtonClass}>
          {isSubmitting ? "Guardando…" : "Guardar e ingresar"}
        </button>
        <button type="button" className={linkButtonClass} onClick={() => goTo("signIn")}>
          Volver
        </button>
      </form>
    );
  } else if (view === "mfa") {
    content = (
      <form onSubmit={onMfa} noValidate>
        <p className="mb-2 text-center text-sm text-slate-500">
          {codeDestination
            ? `Ingresa el código que enviamos a ${codeDestination}.`
            : "Ingresa el código de tu aplicación de autenticación."}
        </p>
        <label className={labelClass} htmlFor="mfa-code">
          Código
        </label>
        <input
          id="mfa-code"
          inputMode="numeric"
          className={inputClass}
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        {messages}
        <button type="submit" disabled={isSubmitting} className={primaryButtonClass}>
          {isSubmitting ? "Verificando…" : "Verificar"}
        </button>
        <button type="button" className={linkButtonClass} onClick={() => goTo("signIn")}>
          Volver
        </button>
      </form>
    );
  } else if (view === "forgot") {
    content = (
      <form onSubmit={onForgot} noValidate>
        <p className="mb-2 text-center text-sm text-slate-500">
          Te enviaremos un código al correo registrado en tu cuenta.
        </p>
        <label className={labelClass} htmlFor="username">
          Usuario o correo
        </label>
        <input
          id="username"
          className={inputClass}
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        {messages}
        <button type="submit" disabled={isSubmitting} className={primaryButtonClass}>
          {isSubmitting ? "Enviando…" : "Enviar código"}
        </button>
        <button type="button" className={linkButtonClass} onClick={() => goTo("signIn")}>
          Volver a iniciar sesión
        </button>
      </form>
    );
  } else if (view === "forgotConfirm") {
    content = (
      <form onSubmit={onForgotConfirm} noValidate>
        <p className="mb-2 text-center text-sm text-slate-500">
          {codeDestination
            ? `Si la cuenta existe, enviamos un código a ${codeDestination}.`
            : "Si la cuenta existe, enviamos un código a su correo."}
        </p>
        <label className={labelClass} htmlFor="reset-code">
          Código
        </label>
        <input
          id="reset-code"
          inputMode="numeric"
          className={inputClass}
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        {newPasswordFields}
        {messages}
        <button type="submit" disabled={isSubmitting} className={primaryButtonClass}>
          {isSubmitting ? "Guardando…" : "Cambiar contraseña"}
        </button>
        <button type="button" className={linkButtonClass} onClick={() => goTo("signIn")}>
          Volver a iniciar sesión
        </button>
      </form>
    );
  } else {
    content = (
      <form onSubmit={onSignIn} noValidate>
        <p className="mb-2 text-center text-sm text-slate-500">
          Inicia sesión con tu cuenta del colegio.
        </p>
        <label className={labelClass} htmlFor="username">
          Usuario o correo
        </label>
        <input
          id="username"
          className={inputClass}
          autoComplete="username"
          autoCapitalize="none"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <label className={labelClass} htmlFor="password">
          Contraseña
        </label>
        <input
          id="password"
          type="password"
          className={inputClass}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {messages}
        <button type="submit" disabled={isSubmitting} className={primaryButtonClass}>
          {isSubmitting ? "Ingresando…" : "Ingresar"}
        </button>
        <button type="button" className={linkButtonClass} onClick={() => goTo("forgot")}>
          ¿Olvidaste tu contraseña?
        </button>
      </form>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-brand-50 px-4">
      <div className="w-full max-w-sm rounded-xl border border-brand-100 bg-white p-8 shadow-sm">
        <LoginBrandHeader />
        {content}
      </div>
    </div>
  );
}

function LocalLoginForm({
  onLogin,
}: {
  onLogin: (username: string, password: string) => Promise<void>;
}) {
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  async function onSubmit(values: FormValues) {
    setServerError(null);
    try {
      await onLogin(values.username, values.password);
      navigate("/");
    } catch (error) {
      setServerError(error instanceof ApiError ? error.message : "No se pudo iniciar sesión.");
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-brand-50 px-4">
      <form
        onSubmit={handleSubmit(onSubmit)}
        className="w-full max-w-sm rounded-xl border border-brand-100 bg-white p-8 shadow-sm"
        noValidate
      >
        <LoginBrandHeader />
        <p className="mb-6 text-center text-sm text-slate-500">
          Ingreso de desarrollo local (adaptador temporal, no Cognito).
        </p>

        <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="username">
          Usuario
        </label>
        <input
          id="username"
          className="focus-ring mb-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          autoComplete="username"
          {...register("username")}
        />
        {errors.username && (
          <p className="mb-2 text-sm text-red-600">{errors.username.message}</p>
        )}

        <label className="mb-1 mt-3 block text-sm font-medium text-slate-700" htmlFor="password">
          Contraseña
        </label>
        <input
          id="password"
          type="password"
          className="focus-ring mb-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          autoComplete="current-password"
          {...register("password")}
        />
        {errors.password && (
          <p className="mb-2 text-sm text-red-600">{errors.password.message}</p>
        )}

        {serverError && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {serverError}
          </p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="focus-ring mt-5 w-full rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {isSubmitting ? "Ingresando…" : "Ingresar"}
        </button>

        <p className="mt-4 text-xs text-slate-600">
          Usuarios de prueba tras `make seed`: admin.demo, docente.demo, alumno.demo,
          tutor.demo — contraseña: aula-local-dev.
        </p>
      </form>
    </div>
  );
}
