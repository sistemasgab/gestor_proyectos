# Plan del proyecto: herramienta interna de gestión de trabajo

**Grupo GAB** · 3 de diciembre de 2026 (zona America/Mazatlan)

Este documento convierte el análisis de funciones de monday.com y las decisiones de stack, despliegue y autenticación ya tomadas en un plan de trabajo. No es una especificación cerrada: lo que aún no está decidido está en [Pendientes por decidir](#pendientes-por-decidir).

---

## 1. Objetivo y alcance

Construir una herramienta propia, inspirada en monday.com, para organizar el trabajo del grupo (tableros, tareas, responsables, campos a la medida, filtros, archivos y comentarios). El primer objetivo concreto es cubrir con solidez un tablero real como *Departamento de sistemas*, no clonar todo el catálogo de monday.

**En alcance (producto inicial)**

- Aplicación web para el equipo interno.
- API propia, con los mismos permisos en todos los clientes.
- Autenticación propia con Better Auth integrada en la API: el administrador da de alta a los usuarios; no hay registro abierto.
- Servidor MCP que habla con esa API, para usar la herramienta desde un asistente con las mismas reglas de acceso.
- Infraestructura en Vercel (web), Railway (API), Supabase (base de datos) y Cloudflare R2 (archivos).

**Fuera de alcance por ahora**

- App móvil nativa (queda prevista con Expo / React Native, no entra en las fases iniciales).
- Automatizaciones, Gantt, dashboards, fórmulas, conexión entre tableros, columnas espejo e integraciones tipo marketplace.
- Auto-registro de usuarios (solo un administrador crea cuentas).
- Inicio de sesión con Odoo u otros proveedores externos (SSO).
- Migración automática desde monday.com (se decide después; ver pendientes).

La referencia de producto es el análisis [Qué copiar de monday.com](https://cursor.com/canvas/store-865b3335-ef2e-43e8-bb92-a16dcc7179b0/7652bb30-f1be-498c-816c-49a9bcbd590d). Este plan manda sobre ese análisis cuando hay una decisión posterior (por ejemplo, el stack y la autenticación con Better Auth).

---

## 2. Decisiones tomadas

| Tema | Decisión |
| --- | --- |
| Naturaleza | Herramienta interna propia, no un producto comercial ni una copia total de monday. |
| Frontend | React + Vite, TypeScript, Tailwind CSS, shadcn/ui, TanStack Router, TanStack Query, TanStack Table, dnd-kit, React Hook Form. |
| Backend | Express + TypeScript. |
| Base de datos | PostgreSQL en Supabase. Prisma como ORM (elección frente a Drizzle). |
| Validación y contrato | Zod en un paquete compartido, usado por web, API, MCP y, más adelante, móvil. OpenAPI se genera a partir de esos esquemas. |
| Monorepo | pnpm workspaces + Turborepo. |
| Calidad | ESLint, Prettier, Husky + lint-staged. Pruebas: Vitest, React Testing Library, Supertest, Playwright, MSW, pgTAP, cobertura con Vitest Coverage V8. |
| Despliegue | Frontend en Vercel, backend en Railway, base de datos en Supabase y archivos en Cloudflare R2. CI/CD con GitHub Actions. Docker para la infra local. |
| Identidad | Better Auth montado en Express, con adaptador de Prisma y tablas propias en Postgres. Correo y contraseña, sesiones en cookie guardadas en la base. Plugins: `admin` (alta y baja de usuarios, roles), `emailOTP` (verificación y cambio de correo por código). Sin auto-registro (`disableSignUp: true`). No se usa Supabase Auth ni Odoo. Ver sección 6. |
| Correo transaccional | Obligatorio desde Fase 0 (recuperación de contraseña y códigos de verificación). **Resend** por API HTTPS (SDK oficial), con el dominio `agricolagab.com` verificado en Resend (DKIM y SPF) y remitente `no-reply@agricolagab.com`. Al ser HTTPS, no depende de que Railway permita SMTP saliente. En desarrollo y CI se usa **Mailpit** (SMTP de captura en Docker); nunca se envía a direcciones reales. El envío pasa por un puerto `EmailSender` con dos adaptadores, `resend` y `smtp`, seleccionables por la variable `EMAIL_TRANSPORT`. |
| Dominio | `agricolagab.com`. En producción: `app.agricolagab.com` (web) y `api.agricolagab.com` (API). La demo usa el dominio por defecto de Vercel con *rewrite* hacia la API (ver sección 6). |
| Archivos | Cloudflare R2 (API compatible con S3; ya lo tienen). Express firma URLs de subida y descarga con `@aws-sdk/client-s3` y `@aws-sdk/s3-request-presigner`. El bucket es privado. |
| MCP | App `apps/mcp` con el SDK oficial de TypeScript; llama a la misma API y hereda los permisos del usuario. |
| Móvil | Expo / React Native, en una fase posterior. |
| Observabilidad | Logs con pino; errores con Sentry. |

### Qué aportan las piezas aprobadas además del stack base

Estas herramientas se sumaron al stack y conviene tener claro para qué sirve cada una:

- **Paquete `shared` con esquemas Zod.** Una sola fuente de verdad para el cuerpo de las peticiones, las respuestas y los tipos de columna. Web, API, MCP y el futuro móvil importan lo mismo: si cambia un campo, falla el typado y la validación en todos lados.
- **Tailwind + shadcn/ui.** Estilos utilitarios y componentes accesibles (diálogos, menús, tablas, formularios) que se copian al repo y se pueden ajustar, sin atarse a un kit cerrado.
- **TanStack Router.** Enrutado tipado en el cliente, alineado con el resto de TanStack (Query y Table).
- **TanStack Table.** Tablas con columnas dinámicas, orden y, más adelante, virtualización cuando un tablero crezca.
- **dnd-kit.** Arrastrar y soltar para reordenar grupos, elementos o, en Fase 2, tarjetas de un kanban.
- **React Hook Form.** Formularios de alta y edición (tarea, columnas, login) con validación Zod, sin re-renderizar de más.
- **`apps/mcp` + SDK oficial.** Expone herramientas (listar tableros, crear una tarea, comentar) a un asistente. No habla con la base de datos: llama a la API con el token del usuario, así no hay un camino paralelo que se salte los permisos.
- **Husky + lint-staged.** Antes de cada commit corren lint y formato solo sobre los archivos cambiados, para no subir código que el CI va a rechazar.
- **pino.** Logger JSON rápido para Node. En local se puede leer en texto; en Railway queda estructurado (nivel, request id, usuario).
- **Sentry.** Captura excepciones y rendimiento en web y API en staging/producción, con aviso cuando algo se rompe fuera del horario de quien desarrolla.
- **OpenAPI generado desde Zod.** La documentación de la API (y clientes o pruebas de contrato) sale de los mismos esquemas. No se mantiene a mano un `openapi.yaml` que se desincroniza.

### Notas técnicas ya acordadas sobre Prisma y Supabase

- Los valores de campos personalizados viven en `JSONB`. Prisma sirve para el modelo y las migraciones; los filtros complejos sobre esos campos (por ejemplo, «estado = En proceso y fecha < hoy») probablemente requieran SQL crudo o vistas/índices, no solo el cliente de Prisma.
- Supabase expone dos formas de conexión y hay que usar las dos: **conexión pooled** (pgBouncer, puerto 6543, modo transacción) para la aplicación en Railway, y **conexión directa** (puerto 5432) para `prisma migrate`. En el schema de Prisma: `url` = pooled (`DATABASE_URL`) y `directUrl` = directa (`DIRECT_URL`).
- Con Better Auth la sesión no es un JWT de Supabase, así que RLS no recibe la identidad del usuario de forma nativa. La API es el único guardián de permisos; RLS puede añadirse más adelante como defensa extra (por ejemplo, denegando todo acceso con la clave `anon`).

---

## 3. Arquitectura

```mermaid
flowchart LR
  subgraph Clientes
    Web["apps/web\nVercel"]
    MCP["apps/mcp"]
    Mobile["apps/mobile\nfuturo"]
  end

  API["apps/api\nExpress + Better Auth\nen Railway"]
  Mail["Resend\nno-reply@agricolagab.com"]

  subgraph Supabase
    PG[("PostgreSQL")]
    RT["Realtime\npor decidir"]
  end

  R2["Cloudflare R2\nbucket privado"]

  Web -->|HTTPS + cookie de sesión| API
  MCP -->|HTTPS + token\npor definir| API
  Mobile -.->|más adelante| API
  API -->|enlaces de recuperación\ny códigos OTP| Mail
  API -->|Prisma, conexión pooled| PG
  API -->|API S3, firma URLs| R2
  Web -->|PUT/GET prefirmado| R2
  Web -.->|opción| RT
```

Flujo resumido: el navegador (o el MCP) solo habla con la API para mutar datos. La API valida la sesión (Better Auth), aplica permisos, escribe en PostgreSQL y firma URLs de corta duración hacia R2; el archivo viaja directo entre el navegador y el bucket. Usuarios, sesiones y tokens de verificación viven en el mismo Postgres; no hay un proveedor de identidad externo. Ningún cliente accede a la base con la service role key ni al bucket con las claves de R2.

---

## 4. Estructura del monorepo

```
monday-gab/
├── apps/
│   ├── web/                 # React + Vite (Vercel)
│   ├── api/                 # Express (Railway)
│   ├── mcp/                 # servidor MCP (SDK oficial)
│   └── mobile/              # Expo / React Native (no en fases iniciales)
├── packages/
│   ├── shared/              # esquemas Zod, tipos, constantes
│   ├── db/                  # Prisma: schema, migraciones, cliente
│   ├── ui/                  # componentes shadcn/ui compartidos (opcional al inicio)
│   └── config/              # ESLint, TypeScript, Prettier
├── .github/workflows/       # CI/CD
├── docker-compose.yml       # Postgres, MinIO (equivalente local de R2) y Mailpit (captura de correo)
├── pnpm-workspace.yaml
├── turbo.json
└── PLAN.md
```

`packages/ui` puede esperar a que `apps/web` tenga dos o tres pantallas reales; al inicio los componentes de shadcn pueden vivir en la web y extraerse cuando se repitan. `apps/mobile` se reserva en el workspace para no rediseñar el monorepo después, pero no se implementa hasta Fase 3.

Turborepo orquesta `lint`, `typecheck`, `test`, `build` y `dev` en el orden correcto (por ejemplo, `db` y `shared` antes de `api` y `web`).

---

## 5. Modelo de datos

El subelemento no es una tabla aparte: es un `Item` con `parent_id`. Los valores de columna se guardan en `JSONB`, validados en la API con Zod según el tipo de la columna (texto, estado, personas, fecha, número, desplegable, archivo, etc.).

```mermaid
erDiagram
  Workspace ||--o{ Board : contiene
  Board ||--o{ Group : tiene
  Board ||--o{ Column : define
  Board ||--o{ BoardMember : tiene
  Group ||--o{ Item : agrupa
  Item ||--o{ Item : padre
  Item ||--o{ ColumnValue : tiene
  Column ||--o{ ColumnValue : tipifica
  User ||--o{ BoardMember : es
  User ||--o{ Comment : escribe
  Item ||--o{ Comment : tiene
  Item ||--o{ File : tiene
  Comment ||--o{ File : puede_tener
  Item ||--o{ ActivityLog : tiene
  Board ||--o{ ActivityLog : tiene
  User ||--o{ Notification : recibe
  User ||--o{ Session : tiene
  User ||--o{ Account : tiene
  User {
    string id
    string email
    boolean emailVerified
    string name
    string role
    boolean banned
    string banReason
  }
  Column {
    string id
    string type
    json settings
  }
  ColumnValue {
    string id
    json value
  }
  BoardMember {
    string role
  }
  File {
    string bucket
    string key
  }
```

| Entidad | Rol |
| --- | --- |
| `Workspace` | Agrupa tableros. Aunque al inicio haya uno solo, la entidad existe desde el día uno. |
| `Board` | Tablero: nombre, visibilidad, espacio y dueño. |
| `Group` | Sección ordenable dentro del tablero (Pendientes, En proceso, Terminadas). |
| `Item` | Tarea o fila. `parent_id` opcional para subelementos (Fase 2). |
| `Column` | Definición del campo: tipo, título y ajustes (etiquetas, opciones, formato). |
| `ColumnValue` | Valor de una columna en un elemento, en `JSONB`. |
| `User` | Tabla de Better Auth extendida: nombre, correo, `emailVerified`, rol global (`admin`/`member`) y campos de baja del plugin `admin` (`banned`, `banReason`, `banExpires`). Solo un administrador crea usuarios. Los permisos se atan siempre a `User.id`, nunca al correo. |
| `Session`, `Account`, `Verification` | Tablas propias de Better Auth: sesiones activas, credencial (hash de contraseña) y tokens de corta duración (recuperación de contraseña, códigos OTP). Se generan con el CLI de Better Auth y se versionan con Prisma. |
| `BoardMember` | Acceso de un usuario a un tablero y su rol (dueño, editor, comentarista, visor). |
| `Comment` | Comentario o actualización en un elemento (autor, texto, fecha). Las menciones quedan para Fase 2. |
| `File` | Metadatos del archivo (nombre, tipo, tamaño, `bucket` y `key` en R2). El binario no va en Postgres. Puede colgar del elemento o de un comentario. |
| `ActivityLog` | Bitácora de solo inserción: quién cambió qué campo, valor anterior y nuevo. No se mezcla con los comentarios. En Fase 1 puede quedar mínima o aplazarse a Fase 2. |
| `Notification` | Aviso in-app (asignación, comentario). Correo y bandeja completa están pendientes de decisión. |

Índices previstos desde el MVP: único `(item_id, column_id)` en valores; `(board_id, position)` en grupos y elementos; GIN sobre `ColumnValue.value` cuando empiecen los filtros reales; `User.email` único.

---

## 6. Autenticación y permisos

**Identidad.** Better Auth, montado dentro de `apps/api` (handler de Express en `/api/auth/*`, registrado antes de `express.json()`), con el adaptador de Prisma. Correo y contraseña con hash propio de la librería. No hay auto-registro (`emailAndPassword.disableSignUp: true`); toda cuenta la crea un administrador.

**Capacidades requeridas y cómo se cubren**

| Capacidad | Implementación |
| --- | --- |
| Alta de usuarios por un administrador | Plugin `admin` (`createUser`). La cuenta se crea **sin contraseña conocida por el admin**: el usuario define la suya con un enlace de recuperación (ver abajo). |
| Inicio de sesión | `emailAndPassword`. Sesión en cookie `httpOnly`, guardada en la tabla `Session`. |
| Recuperación de contraseña | Enlace con vencimiento y de un solo uso. Dos canales: correo (flujo nativo `requestPasswordReset` → `sendResetPassword`) y enlace copiable por un administrador (endpoint propio, ver abajo). |
| Baja de usuarios | `admin.banUser`: bloquea el inicio de sesión y revoca todas sus sesiones al instante. **No se borran usuarios**, para conservar la autoría de comentarios, archivos y bitácora. Reversible con `unbanUser`. |
| Cambio de correo sin afectar permisos | `emailOTP` con `changeEmail.enabled: true`: el código se envía al correo nuevo y el cambio se aplica solo tras verificarlo. Los permisos (`BoardMember`, rol) cuelgan de `User.id`, así que no cambian. |
| Confirmación de correo por código | `emailOTP` con `expiresIn` (p. ej. 300 s) y `allowedAttempts` (p. ej. 5; al excederse el código queda inválido). Además, `rateLimit.customRules` en las rutas de envío y verificación del código. |

**Configuración de seguridad obligatoria**

- `revokeSessionsOnPasswordReset: true` (por defecto viene en `false`): recuperar la contraseña cierra todas las sesiones abiertas.
- `rateLimit.storage: "database"` (o almacenamiento secundario tipo Redis más adelante). En memoria, el límite se reinicia con cada deploy y no se comparte entre instancias de Railway.
- Reglas de rate limit más estrictas en `/sign-in/email`, `/request-password-reset` y en las rutas de OTP.
- `resetPasswordTokenExpiresIn`: 1 hora para el enlace enviado por correo.

**Enlace de recuperación copiable por un administrador**

Decisión: el administrador puede generar y copiar un enlace de recuperación para enviarlo por otro canal (por ejemplo, mensajería), con tiempo límite y de un solo uso. El mismo flujo sirve para el alta: el admin crea la cuenta y comparte el enlace para que el usuario defina su contraseña.

El flujo nativo `requestPasswordReset` no devuelve el enlace a quien lo solicita (lo entrega a `sendResetPassword` y responde con un mensaje genérico para no revelar qué cuentas existen). Por eso se agrega un endpoint propio, `POST /v1/admin/users/:userId/reset-link`, que:

1. Exige rol `admin` y tiene su propio rate limit.
2. Elimina cualquier token de recuperación vigente de ese usuario, para que nunca haya dos enlaces activos.
3. Crea el token en la tabla `Verification` con el **mismo formato que usa Better Auth** (`identifier = "reset-password:<token>"`, `value = userId`), con un vencimiento más corto que el del correo (15–30 min).
4. Devuelve el enlace a la web, que lo muestra **una sola vez** con un botón de copiar.
5. Registra en `ActivityLog` qué admin lo generó, para quién y cuándo (nunca el token).

El canje lo hace el endpoint nativo `resetPassword`, que valida el vencimiento y consume el token dentro de la misma transacción que cambia la contraseña. Con dos peticiones simultáneas, solo la primera gana. Así no se reimplementa lógica de seguridad.

Contrapartida: se depende del formato interno `reset-password:<token>`. Un test de integración genera el enlace con el endpoint propio y lo canjea con el nativo; si una actualización de Better Auth cambia el formato, el CI falla antes de llegar a producción.

**Dominio y cookies.** La sesión viaja en una cookie, así que el navegador tiene que ver la web y la API bajo el mismo dominio. Las cookies entre `*.vercel.app` y `*.railway.app` no funcionan de forma fiable.

- **Demo:** la web en el dominio por defecto de Vercel, con un *rewrite* de `/api/*` hacia la API en Railway. La cookie queda como propia del dominio de la web y no hace falta un dominio personalizado. Costo: un salto de red extra por petición, aceptable para una herramienta interna.
- **Producción:** `app.agricolagab.com` y `api.agricolagab.com`, con la opción de cookies entre subdominios de Better Auth (o se mantiene el *rewrite*). El cambio no toca la lógica de autenticación, solo `BETTER_AUTH_URL`, los orígenes de confianza y CORS.

**Salida de personal.** Ya no hay sincronización con Odoo: cuando alguien deja la empresa, hay que darlo de baja en esta herramienta además de en Odoo. Es un cambio de proceso que debe quedar documentado en el procedimiento de bajas.

**Permisos.** Se aplican siempre en el servidor, también cuando la llamada viene del MCP.

- Rol de cuenta: `admin` o `member` (visor e invitado, más adelante).
- Rol en el tablero, vía `BoardMember`: dueño, editor, comentarista o visor.
- Un enlace directo a una tarea no debe saltarse el acceso al tablero.
- Un usuario que deja de estar en el tablero, o que es dado de baja, deja de ver y de mutar datos.

**Supabase Auth** no se usa. La autorización vive en la API y se comprueba en cada ruta; RLS solo podría sumarse como defensa extra.

---

## 7. Diseño de la API

API HTTP JSON en Express, versionada bajo `/v1`. Autenticación por la sesión de Better Auth (cookie). Las rutas de autenticación las expone Better Auth bajo `/api/auth/*` (inicio y cierre de sesión, sesión actual, recuperación de contraseña, OTP, cambio de correo y las acciones de administración del plugin `admin`); no se reimplementan en `/v1`. Validación de entrada y forma de salida con los esquemas de `packages/shared`. A partir de esos esquemas se genera el documento OpenAPI.

Recursos principales del MVP:

| Método | Ruta | Uso |
| --- | --- | --- |
| `*` | `/api/auth/*` | Handler de Better Auth (sesión, recuperación, OTP, cambio de correo, alta y baja de usuarios por el admin). |
| `GET` | `/v1/me` | Usuario actual, rol y tableros accesibles. |
| `POST` | `/v1/admin/users/:userId/reset-link` | Generar un enlace de recuperación copiable (solo admin, vencimiento corto, un solo uso). Ver sección 6. |
| `GET` / `POST` | `/v1/workspaces` | Listar y crear espacios. |
| `GET` / `POST` | `/v1/boards` | Listar (solo los permitidos) y crear tableros. |
| `GET` / `PATCH` / `DELETE` | `/v1/boards/:boardId` | Detalle, cambios de estructura y archivo o baja. |
| `GET` / `POST` | `/v1/boards/:boardId/members` | Accesos al tablero. |
| `GET` / `POST` | `/v1/boards/:boardId/groups` | Grupos. |
| `GET` / `POST` | `/v1/boards/:boardId/columns` | Definición de campos. |
| `GET` / `POST` | `/v1/boards/:boardId/items` | Listar con filtros y agrupación; crear tarea. |
| `GET` / `PATCH` / `DELETE` | `/v1/items/:itemId` | Detalle y edición (incluido cambio de grupo o de valores). |
| `PATCH` | `/v1/items/:itemId/columns/:columnId` | Cambiar un valor de campo. |
| `GET` / `POST` | `/v1/items/:itemId/comments` | Comentarios. |
| `GET` / `POST` | `/v1/items/:itemId/files` | Listar, pedir URL prefirmada de subida y confirmar que el objeto quedó en R2. |
| `GET` | `/v1/notifications` | Listado in-app, si entra en el MVP según lo que se decida. |

Errores con forma estable (`code`, `message`, `details`). Listados paginados. Los filtros sobre `JSONB` se traducen a SQL parametrizado en el servidor, no a consultas armadas en el cliente.

---

## 8. Servidor MCP

`apps/mcp` usa el SDK oficial de TypeScript para MCP. No tiene lógica de negocio propia: toma las credenciales del usuario, llama a `/v1` y devuelve el resultado. Cómo obtiene esas credenciales está **por definir**: un token de sesión enviado como Bearer (plugin `bearer` de Better Auth) si el MCP corre local por stdio, u OAuth si es remoto (Better Auth ofrece plugins de proveedor OAuth; hay que verificar su encaje con la especificación de MCP). Así, listar, crear o comentar respeta exactamente los mismos permisos.

Herramientas previstas en la primera entrega del MCP (alineadas al MVP; se pueden ir habilitando cuando la API exista):

| Herramienta | Qué hace |
| --- | --- |
| `list_workspaces` | Espacios visibles para el usuario. |
| `list_boards` | Tableros a los que tiene acceso. |
| `get_board` | Estructura: grupos, columnas y miembros. |
| `list_items` | Elementos de un tablero, con filtros (responsable, estado, fecha, texto). |
| `get_item` | Detalle de una tarea, valores, comentarios y archivos. |
| `create_item` | Crear una tarea en un grupo, con valores iniciales. |
| `update_column` | Cambiar el valor de un campo. |
| `assign_item` | Asignar o cambiar responsables. |
| `add_comment` | Comentar en una tarea. |
| `list_my_items` | Tareas asignadas al usuario actual. |

Subir archivos por MCP puede esperar; es más incómodo en ese canal y no es crítico para el primer corte.

---

## 9. Tiempo real

Cuando alguien cambia un estado o comenta, el resto del equipo debería verlo sin recargar. Hay dos caminos, **aún no decididos**:

1. **Supabase Realtime**, escuchando cambios en Postgres (o en un canal por tablero). Menos infraestructura propia; pero Supabase Realtime autentica con JWT de Supabase y la sesión es de Better Auth, así que habría que emitir un token compatible. Además hay que cuidar filtros por permiso y que el cliente no reciba filas de un tablero ajeno.
2. **WebSockets en Express** (por ejemplo `ws` o Socket.io, detrás de Railway). Control total y la misma sesión de la API; más trabajo de conexión, reconexión y escala.

En Fase 1 es aceptable un refresco puntual (reconsultar al mutar, o un poll suave en el tablero abierto) y dejar el canal en vivo para cuando el uso concurrente lo pida. La decisión está en pendientes.

---

## 10. Archivos

- Binarios en **Cloudflare R2**, en un bucket privado (por ejemplo `item-files`). R2 habla la API de S3; no se usa Supabase Storage. Staging y producción deben tener buckets (o prefijos) distintos.
- En Postgres solo metadatos (`File`): nombre, MIME, tamaño, `bucket`, `key`, quién subió y a qué elemento o comentario pertenece.
- Flujo de subida:
  1. El cliente pide a la API una URL de subida (`POST /v1/items/:itemId/files`) con nombre, tipo MIME y tamaño.
  2. Express comprueba que el usuario puede editar el elemento, valida los límites de tamaño y tipo definidos en `shared` (documentos e imágenes habituales; un antivirus queda como mejora, no como requisito del MVP) y firma un `PutObject` de corta duración con `@aws-sdk/client-s3` y `@aws-sdk/s3-request-presigner`.
  3. El navegador hace `PUT` directo al bucket; el archivo no transita por Railway.
  4. El cliente confirma a la API y se crea o se actualiza la fila `File`.
- La descarga sigue el mismo criterio: Express verifica el permiso de ver el elemento y firma un `GetObject` de corta duración. El cliente nunca recibe las claves de R2.
- El bucket permanece privado. Hay que configurar CORS en R2 para permitir `PUT` y `GET` solo desde los orígenes de la web (local, staging y producción).

---

## 11. Estrategia de pruebas

| Capa | Herramienta | Qué cubre |
| --- | --- | --- |
| Unidad (shared, api, web) | Vitest | Esquemas Zod, permisos, traducción de filtros, límites de archivo y firma de URLs (con un doble de S3). |
| Componentes web | React Testing Library + MSW | Pantallas y flujos con la API simulada. |
| API HTTP | Supertest + Vitest | Rutas, códigos de error, auth y permisos, sin pasar por el navegador. |
| Base de datos | pgTAP (y, si aporta, pruebas de Prisma contra Postgres de prueba) | Restricciones, índices, y más adelante funciones SQL de filtrado. |
| Autenticación | Supertest + Vitest | Alta por admin, login, baja (revoca sesiones), recuperación por correo, enlace copiable (vence, un solo uso, invalida el anterior), cambio de correo y OTP (vencimiento, intentos y rate limit). Incluye el test de contrato del formato del token de recuperación. |
| Extremo a extremo | Playwright | Login con un usuario semilla, abrir un tablero, crear una tarea, comentar, adjuntar; recuperar contraseña leyendo el correo capturado. |
| Cobertura | Vitest Coverage V8 | Umbral inicial modesto en `shared` y en la lógica de permisos; se sube cuando el núcleo esté estable. |

Los tests de CI no deben llamar a la base de producción, al bucket R2 de producción ni al proveedor de correo real. Postgres, MinIO (equivalente S3 de R2) y Mailpit corren en Docker o como servicios del workflow. Los tests leen los códigos OTP y los enlaces de recuperación con la API REST de Mailpit. Resend nunca se llama desde CI.

**Correo por ambiente**

| Ambiente | Adaptador | Destino | Dónde se ven los correos |
| --- | --- | --- | --- |
| Local | `smtp` | Mailpit (`localhost:1025`) | Bandeja web de Mailpit (`localhost:8025`) |
| CI | `smtp` | Mailpit como servicio del workflow | API REST de Mailpit, desde los tests |
| Demo | `resend` | Resend con `agricolagab.com` verificado | Bandeja real del destinatario |
| Producción | `resend` | Resend con `agricolagab.com` verificado y DMARC | Bandeja real del destinatario |

En desarrollo se usan direcciones ficticias (por ejemplo `ana@test.local`). Enviarlas por Resend generaría rebotes que dañan la reputación del dominio; por eso Resend no se usa en local, salvo una prueba manual puntual de la integración con una API key distinta.

---

## 12. CI/CD, ambientes y secretos

**Ambientes**

| Ambiente | Qué es |
| --- | --- |
| Local | Docker Compose para Postgres (o Supabase local) y MinIO como equivalente S3 de R2 (o, si se prefiere, un bucket R2 de desarrollo). API y web en `pnpm dev`. Mailpit para capturar los correos de recuperación y OTP. Un usuario admin semilla. |
| Demo (staging inicial) | Web en Vercel (dominio por defecto + *rewrite* `/api/*` hacia Railway), API en Railway Pro, proyecto Supabase de demo y bucket R2 de demo. Correo por Resend con `agricolagab.com` verificado. Es donde se valida la Fase 0 y se muestra el MVP. |
| Producción | `app.agricolagab.com` + `api.agricolagab.com`, proyecto Supabase de producción y bucket R2 de producción. Correo por Resend con DMARC endurecido y una API key propia de producción. Ver la lista «Antes de producción» en la sección 14. |

**Pipeline (GitHub Actions)**

En cada pull request: instalar con pnpm, lint, formato, `typecheck`, pruebas unitarias y de API, y build de `web` y `api`. Playwright puede correr en la rama principal o en un job nightly al principio, para no alargar cada PR, y pasar a obligatorio cuando el flujo de login y tablero esté estable.

Despliegue: Vercel publica `apps/web` al integrar el repo (preview por PR, producción en la rama principal). Railway publica `apps/api` igual. Las migraciones de Prisma se ejecutan en el release de la API con `DIRECT_URL`, nunca contra el pooler.

**Secretos** (GitHub Actions, Railway, Vercel, Supabase y Cloudflare; no van al repo)

- `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`
- `EMAIL_TRANSPORT` (`resend` o `smtp`), `EMAIL_FROM`
- `RESEND_API_KEY` (una por ambiente, con permiso solo de envío; nunca en local ni en CI)
- `SMTP_HOST`, `SMTP_PORT` (solo local y CI, apuntando a Mailpit)
- `DATABASE_URL` (pooled), `DIRECT_URL` (directa)
- Claves de Supabase (URL, `anon` y `service_role` solo en el servidor)
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_ENDPOINT` (el endpoint tiene la forma `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`)
- `SENTRY_DSN` (web y API)
- Credenciales de un usuario de prueba para e2e en staging, si hace falta

Rotación y quién tiene acceso a cada consola quedan por definir (ver pendientes).

---

## 13. Observabilidad

- **pino** en la API: nivel, método, ruta, código, duración, id de request y usuario (sin contraseñas, tokens, códigos OTP ni enlaces de recuperación; las URLs con token se censuran).
- **Sentry** en `apps/web` y `apps/api` para excepciones y un muestreo de rendimiento en staging y producción.
- Logs nativos de Railway y Vercel como respaldo.
- Alertas mínimas: tasa de 5xx, fallos de login masivos o rate limit disparado (posible fuerza bruta), errores al enviar correo y errores al firmar o al acceder a R2.

Métricas de producto (tableros activos, tareas creadas) no son un entregable del MVP.

---

## 14. Fases y entregables

Las fechas concretas no están cerradas; el orden sí. Cada fase se considera lista cuando se puede usar en staging con pruebas automatizadas del núcleo y un pase manual del flujo principal.

### Fase 0 — Cimiento técnico

Monorepo con pnpm, Turborepo, ESLint, Prettier, Husky y lint-staged. Prisma conectado a Supabase (pooled + `directUrl`). Docker Compose local (Postgres, MinIO y Mailpit). Esqueleto de `apps/web`, `apps/api`, `packages/shared` y `packages/db`. Better Auth en la API con todas las capacidades de la sección 6: alta por admin, login, baja, recuperación por correo y por enlace copiable, cambio de correo y confirmación por OTP, con rate limit en base de datos. Web y API bajo el mismo origen con el *rewrite* de Vercel. Envío de correo por el puerto `EmailSender` (Resend en la demo, Mailpit en local y CI). Dominio `agricolagab.com` verificado en Resend: registros DKIM (`resend._domainkey`) y SPF/MX en el subdominio `send` cargados en el DNS del dominio, sin tocar el MX raíz del correo corporativo. Prueba de humo al desplegar: un correo real desde la API en Railway a una bandeja del equipo. CI en GitHub Actions y un despliegue vacío al ambiente demo (Vercel + Railway Pro + Supabase), con el bucket R2 de demo configurado. pino y Sentry enchufados, aunque aún haya poco que observar. OpenAPI todavía puede ser un esqueleto.

**Listo cuando:** en la demo, un admin crea un usuario, le comparte el enlace para definir su contraseña, el usuario entra a una pantalla vacía autenticada y confirma su correo con un código; al darlo de baja pierde la sesión. El CI está en verde.

### Fase 1 — MVP usable

Lo que ya se había marcado como indispensable, más lo mínimo para trabajar en equipo:

- Espacios de trabajo (aunque sea uno) y tableros.
- Grupos y elementos (tareas).
- Acceso de usuarios a tableros y roles admin/miembro.
- Asignación de responsables.
- Campos tipados esenciales: texto, texto largo, estado/etiquetas (sirve también para prioridad), personas, fecha, números, desplegable y archivos.
- Vista tabla, filtros y agrupación.
- Comentarios.
- Archivos en la tarea.
- Notificaciones in-app básicas al asignar o comentar, si se confirma en pendientes; si no, al menos el dato queda modelado.

El servidor MCP puede entregarse al final de esta fase o justo después, cuando la API del MVP esté estable, con las herramientas de la sección 8.

**Listo cuando:** se puede operar un tablero equivalente a *Departamento de sistemas* (grupos, responsable, estado, prioridad, fecha, notas, archivos y comentarios) sin pasar por monday.

### Fase 2 — Operación en equipo

Kanban y calendario. Subelementos (`parent_id`). Menciones. Registro de actividad visible. Equipos. Rol de solo lectura e invitado, si hacen falta. Formularios de captura. Plantillas (duplicar estructura de un tablero). Búsqueda global. Bandeja de notificaciones más completa y correo, si se decide. API ya existe; en esta fase se endurece (límites, versión estable, documentación OpenAPI completa).

### Fase 3 — Plataforma y móvil

Automatizaciones (empezar por unas pocas recetas: al cambiar estado o al llegar una fecha, notificar o mover de grupo). App móvil con Expo / React Native, reutilizando `packages/shared` y la misma API. Gantt o línea de tiempo, dashboards, fórmulas, conexión entre tableros y columnas espejo, dependencias, seguimiento de tiempo, webhooks hacia Odoo u otros sistemas, y permisos por columna **solo si hay un caso de uso real**. Nada de esto entra «para completar el catálogo de monday».

### Antes de producción

Prioridad actual: **primero la demo** (Fase 0 y Fase 1 en el ambiente demo). Los ajustes de dominio y correo se hacen al preparar el paso a producción, no antes:

- [ ] Subdominios `app.agricolagab.com` y `api.agricolagab.com` apuntando a Vercel y Railway, con HTTPS.
- [ ] `BETTER_AUTH_URL`, orígenes de confianza, CORS de la API y CORS del bucket R2 actualizados a los dominios definitivos.
- [ ] Decidir si se mantiene el *rewrite* de Vercel o se pasa a cookies entre subdominios.
- [ ] Registro DMARC (`_dmarc.agricolagab.com`) en modo monitoreo primero y luego endurecido; verificado con correos de prueba a Gmail y a Outlook.
- [ ] API key de Resend propia de producción, con permiso solo de envío, distinta de la de la demo.
- [ ] Plan de Resend acorde al volumen esperado (revisar límites diarios y mensuales en su página de precios).
- [ ] Valorar enviar desde un subdominio (por ejemplo `notificaciones.agricolagab.com`) para aislar la reputación del dominio principal.
- [ ] Proyecto Supabase y bucket R2 de producción separados de los de la demo.
- [ ] Puntos de operación de los pendientes (backups, responsables, costos) resueltos.

---

## 15. Riesgos

| Riesgo | Por qué importa | Mitigación |
| --- | --- | --- |
| Fuerza bruta sobre el login | Las contraseñas ahora son propias; la API es el blanco directo. | Rate limit en base de datos, reglas estrictas en `/sign-in/email`, alerta por picos de fallos. |
| Enlace de recuperación copiable | Quien obtenga el enlace (chat reenviado, captura de pantalla) puede tomar la cuenta. | Vencimiento corto (15–30 min), un solo uso, un único enlace vivo por usuario, se muestra una sola vez, queda en bitácora y se revocan las sesiones al canjearlo. |
| Dependencia del correo | Sin correo no hay recuperación por enlace ni confirmación por OTP. Una caída de Resend, un límite del plan o un DNS mal cargado bloquean esos flujos. | Puerto `EmailSender` (cambiar de proveedor es configuración, no código); dominio verificado desde la Fase 0; DMARC antes de producción; el enlace copiable por un admin sirve como canal alternativo; alerta por errores de envío. |
| Reputación del dominio | Rebotes o quejas desde `agricolagab.com` pueden afectar también al correo corporativo. | Nunca enviar desde desarrollo ni CI a direcciones ficticias por Resend; valorar un subdominio de envío. |
| Formato interno de Better Auth | El enlace copiable depende del formato del token de recuperación. | Test de contrato en CI; versión de Better Auth fijada y actualizada a propósito. |
| Bajas manuales | Sin sincronización con Odoo, alguien que sale de la empresa puede conservar acceso. | `banUser` revoca sesiones al instante; incluir esta herramienta en el procedimiento de bajas de personal. |
| Cookies entre dominios | Con la web y la API en dominios distintos, la sesión falla. | Demo: *rewrite* de Vercel. Producción: subdominios de `agricolagab.com`. |
| Filtros sobre `JSONB` | Es el punto débil de Prisma para este modelo. | SQL parametrizado, índices GIN y, si hace falta, columnas generadas para estado, responsable y fecha. |
| Conexiones a Supabase | Migrar por el pooler rompe Prisma; usar la conexión directa en la app puede agotar conexiones. | `DATABASE_URL` + `DIRECT_URL` desde el primer día; esto se prueba en Fase 0. |
| Archivos en R2 | Un bucket público, una clave filtrada o una URL prefirmada sin chequeo de permisos expone documentos del equipo. | Bucket privado, firma solo en Express después de validar el acceso, URLs de corta duración, CORS limitado a los orígenes de la app, y buckets (o prefijos) distintos por ambiente. |
| Alcance | Intentar kanban, automatizaciones o móvil antes de que la tabla y los permisos estén sólidos retrasa el MVP. | Respetar las fases. El criterio de «listo» de Fase 1 es un tablero real, no un prototipo de todo. |
| Permisos en varios clientes | Web, MCP y el futuro móvil podrían divergir. | Un solo punto de autorización en la API; el MCP no toca la base. |
| Datos actuales en monday | El equipo ya trabaja ahí; un corte en seco o una migración mal hecha genera doble captura o pérdida. | Plan de migración o convivencia explícito (está pendiente). |
| Operación | Sin dueño de secretos, backups y de quién corrige una caída, el sistema queda frágil después del primer despliegue. | Definir responsable y rutina de backup antes de producción (pendiente). |

Un riesgo de producto, no técnico: si la herramienta no se siente tan ágil como monday en la vista tabla, el equipo no la adopta. Fase 1 debe verse y sentirse usable, no solo «correcta en la API».

---

## 16. Pendientes por decidir

Estas preguntas no están cerradas y conviene resolverlas antes de (o durante) la fase que las toca. Ninguna bloquea el arranque de la Fase 0 ni la demo.

1. **Notificaciones por correo.** ¿Las notificaciones del MVP son solo in-app o también por correo? (El proveedor ya está decidido: Resend; su configuración final está en «Antes de producción».)
2. **Tiempo real.** ¿Supabase Realtime, WebSockets en Express, o refresco simple en Fase 1 y decisión después?
3. **Autenticación del MCP.** ¿MCP local con token Bearer de sesión, o remoto con OAuth? Verificar los plugins de Better Auth contra la especificación de MCP.
4. **Multi-empresa.** El grupo puede tener más de una compañía. ¿Una sola instancia de la herramienta para todos, o aislamiento por empresa (por ejemplo, `Workspace` por compañía)? Afecta al modelo de datos; conviene decidirlo antes de la primera migración.
5. **Política de sesión y contraseñas.** Duración de la sesión y renovación, longitud mínima de contraseña y si los administradores deben usar segundo factor (plugin `twoFactor` de Better Auth).
6. **Migración desde monday.** El tablero *Departamento de sistemas* (y otros) ya tienen datos en `gab-agricola.monday.com`. ¿Se importan, se convive un tiempo, o se arranca en limpio?
7. **Dominio de la demo.** Decidido para producción (`app.` y `api.agricolagab.com`). Solo falta decidir si la demo pasa a un subdominio propio (por ejemplo `demo.agricolagab.com`) o se queda en el dominio de Vercel. No bloquea.
8. **Backups y restauración.** Supabase incluye respaldos de Postgres según el plan; R2 no equivale a ese respaldo automático de la base. Falta una política conjunta: retención y prueba de restore de Postgres, y para R2 versionado o reglas de lifecycle, qué hacer con objetos huérfanos al borrar una tarea, y quién lo ejecuta.
9. **Licencias y costos.** Cuentas y planes de Vercel, Railway, Supabase, Cloudflare R2 (ya lo tienen; hay que prever el uso), Sentry y GitHub. No hay cifras en este plan; hay que cotizar y aprobar un techo mensual antes de producción.
10. **Quién mantiene.** Quién desarrolla, quién aprueba accesos de admin, quién tiene las consolas (Vercel, Railway, Supabase, Cloudflare, Sentry) y quién atiende un incidente.
11. **Nombre del producto.** El repo puede llamarse `monday-gab` de forma interna; el nombre que verá el equipo no está elegido.
12. **Visores e invitados.** ¿Hace falta, ya en Fase 2, un rol de solo lectura o acceso para personas externas (proveedores)? Con Better Auth es técnicamente posible (el admin crea la cuenta); falta decidir si se quiere y con qué límites.
13. **Equipos.** Se arman dentro de la herramienta (ya no hay sincronización con Odoo). ¿Hace falta importarlos una vez desde los departamentos de Odoo?
14. **Rotación de secretos.** Quién rota `BETTER_AUTH_SECRET` y las claves de R2 y del correo, y con qué frecuencia.

Cuando se cierre alguno de estos puntos, se actualiza este documento en la misma sección y, si cambia una decisión de la tabla del apartado 2, también esa tabla.

---

*Documento de trabajo. Última actualización: 3 de diciembre de 2026, zona America/Mazatlan (autenticación con Better Auth en lugar de Odoo; enlace de recuperación copiable por un administrador; dominio agricolagab.com, correo con Resend y Mailpit en desarrollo, prioridad a la demo).*
