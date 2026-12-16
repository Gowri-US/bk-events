-- Platform the session signed in from (android | ios | web); shown to admins as "platform used".
ALTER TABLE "auth_sessions" ADD COLUMN "platform" VARCHAR(10);
