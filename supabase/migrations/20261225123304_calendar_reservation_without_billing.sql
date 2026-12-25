alter table public.bookings add column if not exists calendar_source_event_id text, add column if not exists calendar_source_start_at timestamptz, add column if not exists calendar_source_end_at timestamptz;
create unique index if not exists bookings_calendar_source_event_id_unique on public.bookings(calendar_source_event_id) where calendar_source_event_id is not null;
CREATE OR REPLACE FUNCTION public.calculate_booking_price()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare nights integer; cfg jsonb; season jsonb; night date; amount bigint; rev integer; fee bigint;
begin
 -- Imported calendar reservations are occupancy only; never invent a price, payment or invoice.
 if new.calendar_source_event_id is not null then
  if new.calendar_source_start_at is null or new.calendar_source_end_at is null
     or new.calendar_source_end_at <= new.calendar_source_start_at
     or new.start_date is distinct from (new.calendar_source_start_at at time zone 'Europe/Oslo')::date
     or new.end_date is distinct from (new.calendar_source_end_at at time zone 'Europe/Oslo')::date
  then raise exception 'Kalenderreservasjonen mangler gyldig kildetid.'; end if;
  if new.status not in ('approved','rejected') or new.payment_status <> 'unpaid'
     or new.paid_at is not null or new.invoice_url is not null or new.email is not null
     or new.phone is not null or new.linen_count<>0 or new.towel_count<>0 or new.full_cleaning
     or new.basement_rooms or new.garage_rooms
  then raise exception 'En kalenderreservasjon skal ikke ha pris, kundekontakt eller betalingsinformasjon.'; end if;
  new.price_version:=null; new.booking_total_ore:=null; new.pricing_snapshot:=null; new.pricing_revision:=null;
  return new;
 end if;
 if tg_op='UPDATE' and old.calendar_source_event_id is not null then
  raise exception 'En importert kalenderreservasjon må behandles særskilt før den kan bli en bestilling.';
 end if;
 if tg_op='INSERT' then
  select settings,revision into cfg,rev from public.booking_price_settings where id=1;
  if cfg is null then raise exception 'Prisoppsettet er ikke tilgjengelig.'; end if;
  if new.pricing_revision is not null and new.pricing_revision<>rev then raise exception 'Prisene er endret. Last bookingsiden på nytt og kontroller totalen.'; end if;
  if new.pricing_revision is null then new.price_version:='2026-09-17';new.pricing_snapshot:=null;
  else new.price_version:='season-v1';new.pricing_snapshot:=cfg;new.pricing_revision:=rev;end if;
 else
  new.price_version:=old.price_version;new.pricing_snapshot:=old.pricing_snapshot;new.pricing_revision:=old.pricing_revision;
 end if;
 if new.price_version in ('2026-09-17','season-v1') then
  nights:=new.end_date-new.start_date;
  if nights is null or nights<1 or nights>366 then raise exception 'Oppholdet må være mellom 1 og 366 netter.';end if;
  amount:=0;
  if new.price_version='season-v1' then
   cfg:=new.pricing_snapshot;
   for i in 0..nights-1 loop
    night:=new.start_date+i;
    select value into season from jsonb_array_elements(cfg->'seasons') where night between (value->>'start')::date and (value->>'end')::date;
    amount:=amount+(coalesce(season,cfg)->>case when extract(isodow from night) in (5,6) then 'weekend' else 'weekday' end)::bigint;
   end loop;
  else amount:=nights::bigint*1400000;end if;
  if new.basement_rooms or new.garage_rooms then
   if new.price_version<>'season-v1' or not(cfg ? 'extraRooms') then raise exception 'Prisavtalen mangler priser for tilleggsrom.';end if;
   if new.basement_rooms then
    fee:=(cfg#>>'{extraRooms,basement}')::bigint;
    if fee is null or fee<100 or fee>100000000 or fee%100<>0 then raise exception 'Ugyldig pris for kjellerrom.';end if;
    amount:=amount+fee;
   end if;
   if new.garage_rooms then
    fee:=(cfg#>>'{extraRooms,garage}')::bigint;
    if fee is null or fee<100 or fee>100000000 or fee%100<>0 then raise exception 'Ugyldig pris for garasjerom.';end if;
    amount:=amount+fee;
   end if;
  end if;
  new.booking_total_ore:=amount+new.linen_count::bigint*30000+new.towel_count::bigint*15000+case when new.full_cleaning then 300000 else 0 end;
 else
  if new.basement_rooms or new.garage_rooms then raise exception 'Eldre booking mangler prisavtale for tilleggsrom.';end if;
  new.booking_total_ore:=old.booking_total_ore;
 end if;
 return new;
end $function$
;
