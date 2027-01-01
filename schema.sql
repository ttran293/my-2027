CREATE TABLE IF NOT EXISTS public.profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 display_name text, username text unique, timezone text default 'UTC',
 theme text default 'system', color_palette text default 'default',
 visibility text default 'private' not null check(visibility in ('private','colors','public')),
 created_at timestamptz default now()
);
CREATE TABLE IF NOT EXISTS public.entries (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 entry_date date not null,
 rating smallint not null check (rating between 1 and 10),
 comment text check(char_length(comment)<=5000),
 photo_id uuid unique references storage.files(id) on delete set null,
 s3_photo_id uuid unique,
 created_at timestamptz default now(), updated_at timestamptz default now(),
 constraint entries_owner_date unique(user_id,entry_date)
);
insert into storage.buckets(id,max_upload_file_size)
 values('daydot',3000000) on conflict do nothing;
create or replace function public.daydot_check_photo() returns trigger language plpgsql as $$
begin
 if new.photo_id is not null and not exists(
 select from storage.files where id=new.photo_id and uploaded_by_user_id=new.user_id and bucket_id='daydot'
 ) then raise exception 'Invalid photo'; end if;
 new.updated_at=now();
 return new;
end $$;
create or replace trigger daydot_photo before insert or update on public.entries
 for each row execute function public.daydot_check_photo();
