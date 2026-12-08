// TanStack Query keys shared by the board, its cell editors and the item panel.
export const boardKey = (boardId: string) => ['board', boardId];
export const groupItemsKey = (boardId: string, groupId: string) => [
  ...boardKey(boardId),
  'items',
  groupId,
];
export const itemKey = (itemId: string) => ['item', itemId];
export const itemPath = (itemId: string) =>
  '/v1/items/' + encodeURIComponent(itemId);
