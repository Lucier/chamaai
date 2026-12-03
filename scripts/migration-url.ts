/*
 * Importado (primeiro) pelos scripts que mexem na estrutura ou criam o admin: migrate, db-app-role, create-admin e seed.
 *
 * Se MIGRATE_DATABASE_URL existir, ela vira a DATABASE_URL só deste processo. Serve para separar os dois usuários:
 * o app (na Vercel, por exemplo) usa DATABASE_URL com o usuário restrito; as migrações precisam do dono das tabelas.
 * Com as duas no mesmo `.env` local, o app nunca roda com a conexão do dono por engano e os scripts nunca tentam
 * migrar com o usuário restrito.
 */
if (process.env.MIGRATE_DATABASE_URL) process.env.DATABASE_URL = process.env.MIGRATE_DATABASE_URL
