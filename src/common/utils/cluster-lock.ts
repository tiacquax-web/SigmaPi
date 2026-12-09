import { DataSource } from 'typeorm';

/**
 * Executa `fn` em apenas UMA instância do cluster por vez, usando advisory lock do Postgres.
 * Permite rodar várias réplicas da API (alta disponibilidade) sem duplicar tarefas agendadas.
 * Se outra instância já detém o lock, retorna `undefined` sem executar.
 */
export async function withClusterLock<T>(db: DataSource, name: string, fn: () => Promise<T>): Promise<T | undefined> {
  const runner = db.createQueryRunner();
  await runner.connect();
  try {
    const [{ locked }] = await runner.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS locked`, [name]);
    if (!locked) return undefined;
    try {
      return await fn();
    } finally {
      await runner.query(`SELECT pg_advisory_unlock(hashtext($1))`, [name]);
    }
  } finally {
    await runner.release();
  }
}
