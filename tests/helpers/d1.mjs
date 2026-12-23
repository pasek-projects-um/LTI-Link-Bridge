// A small D1 stand-in on Node's built-in SQLite, with the real migrations and
// foreign keys on, for testing database logic without starting a Worker.
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
export function openDatabase(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  const folder=new URL('../../migrations/',import.meta.url);
  for(const file of readdirSync(folder).filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync(new URL(file,folder),'utf8'));
  const statement=(sql,values=[])=>({
    bind:(...next)=>statement(sql,next),
    run:async()=>({success:true,meta:{changes:Number(sqlite.prepare(sql).run(...values).changes)}}),
    first:async()=>sqlite.prepare(sql).get(...values)??null,
    all:async()=>({results:sqlite.prepare(sql).all(...values)})
  });
  return {
    sqlite,
    prepare:sql=>statement(sql),
    async batch(statements){
      sqlite.exec('BEGIN');
      try{const results=[];for(const s of statements)results.push(await s.run());sqlite.exec('COMMIT');return results;}
      catch(e){sqlite.exec('ROLLBACK');throw e;}
    },
    count:(table,where='1=1')=>Number(sqlite.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE '+where).get().n)
  };
}
