import {index, integer, primaryKey, sqliteTable, text} from 'drizzle-orm/sqlite-core';

export const games=sqliteTable('games',{
  id:text('id').primaryKey(),
  white:text('white'), black:text('black'),
  whiteSet:text('white_set'), blackSet:text('black_set'),
  whiteSet2d:text('white_set_2d'), blackSet2d:text('black_set_2d'),
  board:text('board').notNull(),
  moves:text('moves').notNull().default('[]'),
  ply:integer('ply').notNull().default(0),
  status:text('status').notNull(),
  result:text('result'),
  created:integer('created').notNull()
},t=>[index('games_white_idx').on(t.white,t.created),index('games_black_idx').on(t.black,t.created)]);

export const purchases=sqliteTable('purchases',{
  player:text('player').notNull(), item:text('item').notNull(), price:integer('price').notNull(),
  separateStyles:integer('separate_styles')
},t=>[primaryKey({columns:[t.player,t.item]})]);
