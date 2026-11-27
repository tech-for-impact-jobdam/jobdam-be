import type { MySql2Database } from 'drizzle-orm/mysql2';
import type * as schema from './schema.js';

/** mysql2/promise Pool. Prefer DRIZZLE for queries. */
export const MYSQL_POOL = Symbol('MYSQL_POOL');
/** Drizzle instance: `@Inject(DRIZZLE) private readonly db: Database`. */
export const DRIZZLE = Symbol('DRIZZLE');
export type Database = MySql2Database<typeof schema>;
