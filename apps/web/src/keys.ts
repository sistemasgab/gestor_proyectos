// TanStack Query keys shared by the board, its cell editors and the item panel.
export const boardKey = (boardId: string) => ['board', boardId];
// Every group's items on a board.
export const boardItemsKey = (boardId: string) => [
  ...boardKey(boardId),
  'items',
];
export const groupItemsKey = (boardId: string, groupId: string) => [
  ...boardItemsKey(boardId),
  groupId,
];
export const itemKey = (itemId: string) => ['item', itemId];
export const itemPath = (itemId: string) =>
  '/v1/items/' + encodeURIComponent(itemId);
// Every confirmed file of an item, including those of its files columns.
export const itemFilesKey = (itemId: string) => [...itemKey(itemId), 'files'];
export const commentFilesKey = (commentId: string) => [
  'comment',
  commentId,
  'files',
];
