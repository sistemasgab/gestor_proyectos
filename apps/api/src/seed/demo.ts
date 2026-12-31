import type { getPrismaClient } from '@gab/db';
import {
  columnSettingsSchemas,
  parseColumnValue,
  type ColumnType,
} from '@gab/shared';
import { hashPassword } from 'better-auth/crypto';
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { randomUUID } from 'node:crypto';
import type { AccessDb } from '../access/index.js';

type Db = ReturnType<typeof getPrismaClient>;
export type SeedUser = { email: string; name: string; password: string };
export type DemoSeedInput = {
  admin: SeedUser;
  member: SeedUser;
  // A spare member reserved for the password recovery E2E flow.
  recovery: SeedUser;
};

export const DEMO_WORKSPACE = 'Grupo GAB';
export const DEMO_BOARD = 'Departamento de sistemas';

const statusLabels = [
  { id: 'not-started', name: 'Sin iniciar', color: '#c4c4c4' },
  { id: 'working', name: 'En curso', color: '#fdab3d' },
  { id: 'stuck', name: 'Detenido', color: '#df2f4a' },
  { id: 'done', name: 'Listo', color: '#00c875' },
];
const priorityLabels = [
  { id: 'low', name: 'Baja', color: '#579bfc' },
  { id: 'medium', name: 'Media', color: '#5559df' },
  { id: 'high', name: 'Alta', color: '#401694' },
  { id: 'critical', name: 'Crítica', color: '#333333' },
];
type ColumnKey = 'owner' | 'status' | 'priority' | 'due' | 'notes' | 'files';
const columns: {
  key: ColumnKey;
  title: string;
  type: ColumnType;
  settings: object;
}[] = [
  { key: 'owner', title: 'Responsable', type: 'people', settings: {} },
  {
    key: 'status',
    title: 'Estado',
    type: 'status',
    settings: { labels: statusLabels },
  },
  {
    key: 'priority',
    title: 'Prioridad',
    type: 'status',
    settings: { labels: priorityLabels },
  },
  { key: 'due', title: 'Fecha', type: 'date', settings: {} },
  { key: 'notes', title: 'Notas', type: 'long_text', settings: {} },
  { key: 'files', title: 'Archivos', type: 'files', settings: {} },
];
const groups = [
  { name: 'Esta semana', color: '#579bfc' },
  { name: 'Próximamente', color: '#a25ddc' },
  { name: 'Terminadas', color: '#00c875' },
];
type Task = {
  group: number;
  name: string;
  owner: 'admin' | 'member';
  status: string;
  priority: string;
  due: string;
  notes?: string;
  comments?: { author: 'admin' | 'member'; body: string }[];
};
const tasks: Task[] = [
  {
    group: 0,
    name: 'Renovar certificados TLS del portal',
    owner: 'admin',
    status: 'working',
    priority: 'high',
    due: '2027-01-08',
    notes: 'Los certificados vencen a mediados de enero.',
    comments: [
      {
        author: 'member',
        body: 'Ya pedí la renovación al proveedor; falta instalarlos.',
      },
    ],
  },
  {
    group: 0,
    name: 'Configurar respaldo nocturno del ERP',
    owner: 'member',
    status: 'not-started',
    priority: 'critical',
    due: '2027-01-06',
    comments: [
      { author: 'admin', body: 'Prioridad máxima antes del cierre fiscal.' },
    ],
  },
  {
    group: 1,
    name: 'Alta de equipos para el área de calidad',
    owner: 'member',
    status: 'stuck',
    priority: 'medium',
    due: '2027-01-20',
    notes: 'Esperando la orden de compra.',
  },
  {
    group: 1,
    name: 'Inventario de licencias de software',
    owner: 'admin',
    status: 'not-started',
    priority: 'low',
    due: '2027-02-03',
  },
  {
    group: 2,
    name: 'Migrar el correo a dominio propio',
    owner: 'admin',
    status: 'done',
    priority: 'high',
    due: '2026-12-15',
  },
];

// Creates the user when missing; never takes over or rewrites an existing one.
async function ensureUser(db: Db, user: SeedUser, role: 'admin' | 'member') {
  const existing = await db.user.findUnique({ where: { email: user.email } });
  if (existing) {
    if (existing.role !== role || !existing.emailVerified)
      throw Error('Refusing to take over an existing identity');
    return existing;
  }
  const id = randomUUID();
  return db.user.create({
    data: {
      id,
      email: user.email,
      name: user.name,
      role,
      emailVerified: true,
      accounts: {
        create: {
          id: randomUUID(),
          providerId: 'credential',
          accountId: id,
          password: await hashPassword(user.password),
        },
      },
    },
  });
}

async function createBoard(
  tx: AccessDb,
  workspaceId: string,
  users: Record<'admin' | 'member', string>,
) {
  const board = await tx.board.create({
    data: {
      workspaceId,
      name: DEMO_BOARD,
      description: 'Tablero de referencia del área de sistemas.',
      visibility: 'workspace',
      ownerId: users.admin,
      members: {
        create: [
          { userId: users.admin, role: 'owner' },
          { userId: users.member, role: 'editor' },
        ],
      },
    },
  });
  const groupKeys = generateNKeysBetween(null, null, groups.length);
  const groupRows = [];
  for (const [index, group] of groups.entries())
    groupRows.push(
      await tx.group.create({
        data: { ...group, boardId: board.id, position: groupKeys[index]! },
      }),
    );
  const columnKeys = generateNKeysBetween(null, null, columns.length);
  const columnRows = {} as Record<ColumnKey, { id: string; type: ColumnType }>;
  for (const [index, column] of columns.entries())
    columnRows[column.key] = await tx.column.create({
      data: {
        boardId: board.id,
        title: column.title,
        type: column.type,
        settings: column.settings,
        position: columnKeys[index]!,
      },
    });
  const lastKey: Record<number, string | null> = {};
  for (const task of tasks) {
    const position = generateKeyBetween(lastKey[task.group] ?? null, null);
    lastKey[task.group] = position;
    const item = await tx.item.create({
      data: {
        boardId: board.id,
        groupId: groupRows[task.group]!.id,
        name: task.name,
        position,
        createdById: users.admin,
      },
    });
    const values: [ColumnKey, unknown][] = [
      ['owner', { userIds: [users[task.owner]] }],
      ['status', { labelId: task.status }],
      ['priority', { labelId: task.priority }],
      ['due', { date: task.due }],
      ...(task.notes ? [['notes', task.notes] as [ColumnKey, unknown]] : []),
    ];
    for (const [key, input] of values) {
      const column = columns.find((c) => c.key === key)!;
      await tx.columnValue.create({
        data: {
          boardId: board.id,
          itemId: item.id,
          columnId: columnRows[key].id,
          // Validate against the same schemas the API enforces.
          value: parseColumnValue(column.type, column.settings, input) as never,
          updatedById: users.admin,
        },
      });
    }
    for (const comment of task.comments ?? [])
      await tx.comment.create({
        data: {
          itemId: item.id,
          authorId: users[comment.author],
          body: comment.body,
        },
      });
  }
  return board;
}

// The E2E flow needs, on a board it did not create: a people column, a status
// column with at least one label and at least one active group.
async function assertReusable(tx: AccessDb, boardId: string) {
  const [columns, groups] = await Promise.all([
    tx.column.findMany({ where: { boardId, archivedAt: null } }),
    tx.group.count({ where: { boardId, archivedAt: null } }),
  ]);
  const missing = [
    !columns.some((c) => c.type === 'people') && 'a people column',
    !columns.some(
      (c) =>
        c.type === 'status' &&
        columnSettingsSchemas.status.safeParse(c.settings).success,
    ) && 'a status column with at least one label',
    !groups && 'an active group',
  ].filter(Boolean);
  if (missing.length)
    throw Error(
      `Board "${DEMO_BOARD}" cannot be reused: it lacks ${missing.join(', ')}. ` +
        'Rename or archive it, or add what is missing, then re-run the seed.',
    );
}

// Idempotent: users, the workspace and the board are looked up by their
// natural keys and only created when missing, so re-running adds nothing.
// An existing active board with the same name keeps its structure and the
// access of everyone else; only the seed users' board access is set.
export async function seedDemo(db: Db, input: DemoSeedInput) {
  const admin = await ensureUser(db, input.admin, 'admin');
  const member = await ensureUser(db, input.member, 'member');
  const recovery = await ensureUser(db, input.recovery, 'member');
  return db.$transaction(async (tx) => {
    const workspace =
      (await tx.workspace.findFirst({
        where: { name: DEMO_WORKSPACE, archivedAt: null },
        orderBy: { createdAt: 'asc' },
      })) ?? (await tx.workspace.create({ data: { name: DEMO_WORKSPACE } }));
    for (const [user, role] of [
      [admin, 'admin'],
      [member, 'member'],
      [recovery, 'member'],
    ] as const)
      await tx.workspaceMember.upsert({
        where: {
          workspaceId_userId: { workspaceId: workspace.id, userId: user.id },
        },
        create: { workspaceId: workspace.id, userId: user.id, role },
        update: {},
      });
    const existing = await tx.board.findFirst({
      where: { workspaceId: workspace.id, name: DEMO_BOARD, archivedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    // Throwing rolls back the workspace memberships above as well.
    if (existing) await assertReusable(tx, existing.id);
    const board =
      existing ??
      (await createBoard(tx, workspace.id, {
        admin: admin.id,
        member: member.id,
      }));
    // As on a fresh board: the seed admin is an owner and the member an
    // editor (an existing membership of the member is kept as is).
    await tx.boardMember.upsert({
      where: { boardId_userId: { boardId: board.id, userId: admin.id } },
      create: { boardId: board.id, userId: admin.id, role: 'owner' },
      update: { role: 'owner' },
    });
    await tx.boardMember.upsert({
      where: { boardId_userId: { boardId: board.id, userId: member.id } },
      create: { boardId: board.id, userId: member.id, role: 'editor' },
      update: {},
    });
    return { workspace, board, admin, member, recovery };
  });
}
