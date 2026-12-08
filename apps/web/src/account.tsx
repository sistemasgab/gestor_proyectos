import { useState } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { auth, describe, Failure, session, unwrap } from './api';
import { Form, UserMessage, useFreshAction } from './forms';
import { Projects } from './boards';

// An internal path (with its search and hash) to return to after signing in,
// or undefined for anything that could leave the app.
export function safeRedirect(value: unknown) {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.startsWith('/\\')
  )
    return undefined;
  try {
    const origin = window.location.origin;
    return new URL(value, origin).origin === origin ? value : undefined;
  } catch {
    return undefined;
  }
}

export function Login() {
  const client = useQueryClient();
  const nav = useNavigate();
  const { reset, redirect } = useSearch({ from: '/login' });
  return (
    <>
      <h1>Iniciar sesión</h1>
      {reset && (
        <p role="status">Contraseña actualizada. Ya puede iniciar sesión.</p>
      )}
      <Form
        keys={['email', 'password']}
        submit="Iniciar sesión"
        onSubmit={async (v) => {
          try {
            await unwrap(auth.signIn.email(v), false);
          } catch (e) {
            throw new UserMessage(
              describe(
                e,
                e instanceof Failure && e.status === 403
                  ? 'No se permite el acceso. Consulte con su administrador.'
                  : 'Las credenciales no son válidas.',
              ),
            );
          }
          client.clear();
          await nav({ href: safeRedirect(redirect) ?? '/', replace: true });
        }}
      />
      <Link to="/forgot-password">¿Olvidó su contraseña?</Link>
    </>
  );
}
export function Forgot() {
  const [sent, setSent] = useState(false);
  return (
    <>
      <h1>Recuperar contraseña</h1>
      {sent ? (
        <p role="status">
          Si hay una cuenta asociada a ese correo, recibirá un enlace para
          restablecer su contraseña.
        </p>
      ) : (
        <Form
          keys={['email']}
          submit="Solicitar enlace"
          onSubmit={async ({ email }) => {
            await unwrap(auth.requestPasswordReset({ email }), false);
            setSent(true);
          }}
        />
      )}
      <Link to="/login">Volver al inicio de sesión</Link>
    </>
  );
}
export function Reset() {
  const { token } = useSearch({ from: '/reset-password' });
  const nav = useNavigate();
  return (
    <>
      <h1>Definir contraseña</h1>
      {!token ? (
        <p role="alert">El enlace no es válido. Solicite uno nuevo.</p>
      ) : (
        <Form
          keys={['newPassword', 'confirm']}
          submit="Guardar contraseña"
          onSubmit={async ({ newPassword }) => {
            try {
              await unwrap(auth.resetPassword({ newPassword, token }), false);
            } catch (e) {
              throw new UserMessage(
                describe(
                  e,
                  'El enlace no es válido o ha vencido. Solicite uno nuevo.',
                ),
              );
            }
            await nav({ to: '/login', search: { reset: true }, replace: true });
          }}
        />
      )}
      <Link to="/forgot-password">Solicitar otro enlace</Link>
    </>
  );
}
export function Home() {
  const { data: user } = useSuspenseQuery(session);
  return (
    <>
      <h1>Hola, {user.name}</h1>
      <span className="badge">
        {user.role === 'admin' ? 'Administrador' : 'Miembro'}
      </span>
      {!user.emailVerified && (
        <aside>
          <h2>Verifique su correo electrónico</h2>
          <p>Confirme que tiene acceso a {user.email}.</p>
          <Link to="/verify-email">Verificar correo</Link>
        </aside>
      )}
      <Projects />
    </>
  );
}
export function EmailFlow({ change = false }: { change?: boolean }) {
  const { data: user } = useSuspenseQuery(session);
  const client = useQueryClient();
  const nav = useNavigate();
  const fresh = useFreshAction(user.email);
  const [address, setAddress] = useState('');
  const [notice, setNotice] = useState('');
  async function send(email: string) {
    await fresh.run(async () => {
      if (change)
        await unwrap(auth.emailOtp.requestEmailChange({ newEmail: email }));
      else
        await unwrap(
          auth.emailOtp.sendVerificationOtp({
            email,
            type: 'email-verification',
          }),
        );
      setAddress(email);
      setNotice('Se envió un código a ' + email + '.');
    });
  }
  return (
    <>
      <h1>
        {change ? 'Cambiar correo electrónico' : 'Verificar correo electrónico'}
      </h1>
      <p>Correo actual: {user.email}</p>
      {notice && <p role="status">{notice}</p>}
      {fresh.prompt ??
        (!address ? (
          change ? (
            <Form
              keys={['newEmail']}
              submit="Enviar código"
              onSubmit={({ newEmail }) => send(newEmail)}
            />
          ) : (
            <Form
              keys={[]}
              submit="Enviar código"
              onSubmit={() => send(user.email)}
            />
          )
        ) : (
          <>
            <Form
              keys={['otp']}
              submit="Confirmar código"
              onSubmit={async ({ otp }) =>
                fresh.run(async () => {
                  try {
                    if (change)
                      await unwrap(
                        auth.emailOtp.changeEmail({ newEmail: address, otp }),
                      );
                    else
                      await unwrap(
                        auth.emailOtp.verifyEmail({ email: address, otp }),
                      );
                  } catch (e) {
                    if (e instanceof Failure && e.code === 'SESSION_NOT_FRESH')
                      throw e;
                    throw new UserMessage(
                      describe(
                        e,
                        'El código es incorrecto o ha vencido. Solicite uno nuevo.',
                      ),
                    );
                  }
                  await client.invalidateQueries({
                    queryKey: session.queryKey,
                  });
                  await nav({ to: '/' });
                })
              }
            />
            <Form
              keys={[]}
              submit="Reenviar código"
              onSubmit={() => send(address)}
            />
          </>
        ))}
    </>
  );
}
