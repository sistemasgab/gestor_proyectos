import { useState } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { auth, describe, Failure, session, unwrap } from './api';
import { Form, UserMessage, useFreshAction } from './forms';
import { Projects } from './boards';
import { ArrowLeftIcon, CheckCircleIcon, ClockIcon, MailIcon } from './icons';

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
      <p className="auth-lead">
        Entre con el correo y la contraseña de su cuenta de Grupo GAB.
      </p>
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
      {!sent && (
        <p className="auth-lead">
          Escriba su correo y le enviaremos un enlace para definir una
          contraseña nueva.
        </p>
      )}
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
      <Link to="/login">
        <ArrowLeftIcon />
        Volver al inicio de sesión
      </Link>
    </>
  );
}
export function Reset() {
  const { token } = useSearch({ from: '/reset-password' });
  const nav = useNavigate();
  return (
    <>
      <h1>Definir contraseña</h1>
      {token && (
        <p className="auth-lead">
          Elija la contraseña con la que entrará a partir de ahora.
        </p>
      )}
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
    <div className="page home">
      <header className="page-head">
        <h1>Hola, {user.name}</h1>
        <p>{user.role === 'admin' ? 'Administrador' : 'Miembro'}</p>
      </header>
      {!user.emailVerified && (
        <aside className="banner">
          <MailIcon />
          <div className="banner-text">
            <h2>Verifique su correo electrónico</h2>
            <p>Confirme que tiene acceso a {user.email}.</p>
          </div>
          <Link className="button" to="/verify-email">
            Verificar correo
          </Link>
        </aside>
      )}
      <Projects admin={user.role === 'admin'} />
    </div>
  );
}
// Whether the address is verified, in words and with an icon: never by color
// alone.
export function VerifiedState({ verified }: { verified: boolean }) {
  return (
    <span className={verified ? 'state verified' : 'state'}>
      {verified ? <CheckCircleIcon /> : <ClockIcon />}
      {verified ? 'Verificado' : 'Sin verificar'}
    </span>
  );
}
// One page for both email routes: the first card states the current address
// and holds the verification flow, the second one holds the change flow. Only
// the flow of the current route is live; the other card links to its route.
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
  const flow = (
    <>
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
          <div className="code-entry">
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
          </div>
        ))}
    </>
  );
  return (
    <div className="page email">
      <header className="page-head">
        <h1>Mi correo</h1>
      </header>
      <section className="card">
        <div className="current-email">
          <p>
            <span className="field-label">Correo actual</span>
            <b>{user.email}</b>
          </p>
          <VerifiedState verified={user.emailVerified} />
        </div>
        {!change ? (
          <div className="card-flow">{flow}</div>
        ) : (
          !user.emailVerified && (
            <div className="card-flow">
              <Link className="button secondary" to="/verify-email">
                Verificar correo
              </Link>
            </div>
          )
        )}
      </section>
      <section className="card">
        <h2>Cambiar correo</h2>
        {change ? (
          flow
        ) : (
          <Link className="button secondary" to="/settings/email">
            Cambiar correo electrónico
          </Link>
        )}
      </section>
    </div>
  );
}
