import { expect, it } from 'vitest';
import { boardActionSchema, boardCapabilities } from '../src/index.js';

const roles = ['owner', 'editor', 'commenter', 'viewer'] as const;
const cases = {
  'board.view': 4,
  'comment.write': 3,
  'group.write': 2,
  'item.write': 2,
  'value.write': 2,
  'file.write': 2,
  'column.write': 1,
  'board.update': 1,
  'board.archive': 1,
  'board.members.manage': 1,
};
it('covers every declared board action', () => {
  expect(Object.keys(cases).sort()).toEqual(
    [...boardActionSchema.options].sort(),
  );
});
for (const [action, ranks] of Object.entries(cases))
  it.each(roles)('%s permissions for ' + action, (role) => {
    expect(boardCapabilities[role].some((entry) => entry === action)).toBe(
      roles.indexOf(role) < ranks,
    );
  });
