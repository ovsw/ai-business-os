/*
 * Signing out waits for the account, Magoris's own (ovsw/ai-business-os#119).
 * Its name sits between Tuff's numbers: after 314, whose
 * `auth_end_session` it replaces, and 317, whose `account_hold` it takes,
 * and before Tuff's 318, so the numbers stay Tuff's (`FORK.md`).
 *
 * 314's `auth_end_session` locked the row of the token it was given and
 * so waited for a refresh of that token in flight. A refresh of a newer
 * token of the same line was not waited for there: a browser signing out
 * with a token it still held while another tab renewed the newest one
 * found its own row at once, and waited for the newest only inside its
 * update, whose snapshot was older than the session that refresh was
 * writing. The update ended the spent row and missed its successor, which
 * stayed live after the sign-out.
 *
 * Now it takes the account's hold, exclusively, before it reads the line:
 * a refresh holds it shared from before its spend to its commit
 * (`auth_spend_refresh`, 317), so every refresh of the account has
 * committed, with its successor, or has not spent yet and then finds its
 * token ended. The row is found without a lock first, for whose hold to
 * take: a row lock taken before the hold would deadlock with a refresh
 * that holds it shared and waits for that row. Hold, then rows — the order
 * `put_out` and every signed-in request take them in.
 *
 * The exclusive hold waits at most three seconds (`account_hold`). Signing
 * out does not then fail, with every session left live: it ends what it
 * finds, as 314 did.
 *
 * Rows: none. Locks: none beyond replacing the function.
 */

create or replace function auth_end_session(p_hash text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_actor uuid;
  v_device text;
  v_family uuid;
begin
  select id, actor_id, device, coalesce(family, id) into v_id, v_actor, v_device, v_family
  from refresh_session where token_hash = p_hash;
  if v_id is null then
    return;
  end if;
  begin
    perform account_hold(v_actor, true);
  exception when lock_not_available then
    null;
  end;
  update refresh_session set revoked_at = coalesce(revoked_at, now()), ended_at = now()
  where actor_id = v_actor and ended_at is null
    and (id = v_id
         or coalesce(family, id) = v_family
         or (v_device is not null and device = v_device));
end $$;
