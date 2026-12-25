-- Preserve exactly the current administrator-only read predicate; evaluate the JWT identity once per statement.
alter policy mail_threads_admin_read on public.mail_threads to authenticated using (exists (select 1 from public.admin_users where user_id = (select auth.uid())));
alter policy mail_messages_admin_read on public.mail_messages to authenticated using (exists (select 1 from public.admin_users where user_id = (select auth.uid())));
-- The keepalive function returns a constant and has no schema references.
alter function public.keepalive() set search_path = '';
