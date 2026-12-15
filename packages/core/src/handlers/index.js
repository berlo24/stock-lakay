import { adminHandlers } from './admin.js';
import { stockHandlers } from './stock.js';
import { salesHandlers } from './sales.js';
import { cashHandlers } from './cash.js';
import { inventoryHandlers } from './inventory.js';

export const HANDLERS = { ...adminHandlers, ...stockHandlers, ...salesHandlers, ...cashHandlers, ...inventoryHandlers };
