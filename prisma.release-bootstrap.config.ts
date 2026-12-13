import 'dotenv/config';
import { definePrismaConfig } from '@prisma/cli-engine';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    output: './migrations/snapshots/a6ad4a907408e00bd18314699c16dad9d76f52bc255a908546ad7fcec9815f62',
    db: { connection: process.env.DATABASE_URL! },
  }),
});
