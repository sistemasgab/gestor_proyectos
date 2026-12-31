import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  createBoardSchema,
  createWorkspaceSchema,
  emailSchema,
  MIN_PASSWORD_LENGTH,
  passwordSchema,
} from '@gab/shared';
import { Input } from './components/ui/input';
import { auth, describe, Failure, unwrap } from './api';

const title = z.string().trim().min(1).max(255);
const boardFields = createBoardSchema.shape;
const boardDescription = boardFields.description.unwrap().unwrap();
export const fields = {
  taskName: { label: 'Nueva tarea', schema: title, maxLength: 255 },
  groupName: { label: 'Nuevo grupo', schema: title, maxLength: 255 },
  columnTitle: {
    label: 'Nombre de la columna',
    schema: title,
    maxLength: 255,
  },
  itemName: { label: 'Nombre de la tarea', schema: title, maxLength: 255 },
  boardName: {
    label: 'Nombre del tablero',
    schema: boardFields.name,
    maxLength: boardFields.name.maxLength ?? undefined,
  },
  description: {
    label: 'Descripción',
    schema: boardDescription.trim(),
    required: false,
    multiline: true,
    maxLength: boardDescription.maxLength ?? undefined,
    hint: 'Opcional.',
  },
  workspaceName: {
    label: 'Nombre del espacio de trabajo',
    schema: createWorkspaceSchema.shape.name,
    maxLength: createWorkspaceSchema.shape.name.maxLength ?? undefined,
  },
  name: {
    label: 'Nombre',
    schema: z.string().trim().min(1),
    autoComplete: 'name',
  },
  email: {
    label: 'Correo electrónico',
    schema: emailSchema,
    type: 'email',
    autoComplete: 'email',
  },
  newEmail: {
    label: 'Nuevo correo electrónico',
    schema: emailSchema,
    type: 'email',
    autoComplete: 'email',
  },
  password: {
    label: 'Contraseña',
    schema: z.string().min(1),
    type: 'password',
    autoComplete: 'current-password',
  },
  current: {
    label: 'Contraseña actual',
    schema: z.string().min(1),
    type: 'password',
    autoComplete: 'current-password',
  },
  newPassword: {
    label: 'Nueva contraseña',
    schema: passwordSchema,
    type: 'password',
    autoComplete: 'new-password',
    hint: 'Utilice al menos ' + MIN_PASSWORD_LENGTH + ' caracteres.',
  },
  confirm: {
    label: 'Confirmar contraseña',
    schema: z.string().min(1),
    type: 'password',
    autoComplete: 'new-password',
  },
  otp: {
    label: 'Código de seis dígitos',
    schema: z.string().regex(/^\d{6}$/),
    autoComplete: 'one-time-code',
    inputMode: 'numeric',
    maxLength: 6,
  },
};
type Key = keyof typeof fields;
export function Notice({ children }: { children: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [children]);
  return (
    <p ref={ref} tabIndex={-1} role="alert">
      {children}
    </p>
  );
}
export function Form<K extends Key>({
  keys,
  submit,
  onSubmit,
  clearOnSuccess = false,
  defaults,
  icon,
  children,
}: {
  keys: K[];
  submit: string;
  // A decorative icon drawn before the submit label.
  icon?: ReactNode;
  onSubmit: (values: Record<K, string>) => Promise<void>;
  clearOnSuccess?: boolean;
  defaults?: Partial<Record<K, string>>;
  // Controls beyond the text fields, between them and the submit button; the
  // caller owns their state.
  children?: ReactNode;
}) {
  const id = useId();
  const schema = z
    .object(Object.fromEntries(keys.map((key) => [key, fields[key].schema])))
    .refine((v) => !('confirm' in v) || v.confirm === v.newPassword, {
      path: ['confirm'],
    });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<Record<string, string>>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  });
  const [error, setError] = useState('');
  const send = handleSubmit(async (values) => {
    setError('');
    try {
      await onSubmit(values as Record<K, string>);
      if (clearOnSuccess) reset();
    } catch (e) {
      setError(
        e instanceof UserMessage
          ? e.message
          : describe(e, 'No se pudo completar la solicitud.'),
      );
    }
  });
  // A second submit can arrive before the disabled button renders.
  const busy = useRef(false);
  return (
    <form
      noValidate
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy.current) return;
        busy.current = true;
        try {
          await send(event);
        } finally {
          busy.current = false;
        }
      }}
    >
      {keys.map((key) => {
        const {
          label,
          schema: _,
          hint,
          multiline,
          required = true,
          ...props
        } = fields[key] as {
          label: string;
          schema: z.ZodType;
          hint?: string;
          multiline?: boolean;
        } & ComponentProps<'input'>;
        void _;
        const msg = errors[key]
          ? key === 'confirm'
            ? 'Las contraseñas deben coincidir.'
            : key === 'otp'
              ? 'Introduzca seis dígitos.'
              : (hint ?? 'Revise el campo «' + label + '».')
          : hint;
        const control = {
          ...register(key),
          required,
          maxLength: props.maxLength,
          // Read-only rather than disabled keeps focus and the value
          // announced while a submit is in flight, and prevents typing
          // that a reset on success would discard.
          readOnly: isSubmitting,
          id: id + key,
          'aria-invalid': !!errors[key],
          'aria-describedby': msg ? id + key + '-help' : undefined,
        };
        return (
          <div key={key}>
            <label htmlFor={id + key}>{label}</label>
            {multiline ? (
              <textarea rows={3} {...control} />
            ) : (
              <Input {...props} {...control} />
            )}
            {msg && <small id={id + key + '-help'}>{msg}</small>}
          </div>
        );
      })}
      {children}
      {error && <Notice>{error}</Notice>}
      <button disabled={isSubmitting}>
        {icon}
        {isSubmitting ? 'Procesando…' : submit}
      </button>
    </form>
  );
}
export class UserMessage extends Error {}
export function useFreshAction(email: string) {
  const [retry, setRetry] = useState<null | (() => Promise<void>)>(null);
  async function run(action: () => Promise<void>) {
    try {
      await action();
      setRetry(null);
    } catch (e) {
      if (
        e instanceof Failure &&
        e.status === 403 &&
        e.code === 'SESSION_NOT_FRESH'
      )
        setRetry(() => action);
      else throw e;
    }
  }
  const prompt = retry && (
    <section className="identity-prompt">
      <h2>Confirme su identidad</h2>
      <p>Por seguridad, vuelva a introducir su contraseña para continuar.</p>
      <Form
        keys={['current']}
        submit="Confirmar identidad"
        onSubmit={async ({ current }) => {
          try {
            await unwrap(
              auth.signIn.email({ email, password: current }),
              false,
            );
          } catch (e) {
            throw new UserMessage(
              describe(e, 'No se pudo confirmar su identidad.'),
            );
          }
          await run(retry);
        }}
      />
      <button className="secondary" onClick={() => setRetry(null)}>
        Cancelar
      </button>
    </section>
  );
  return { run, prompt };
}
