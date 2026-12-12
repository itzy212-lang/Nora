-- Where the line sits inside the saved signature image (0 = top, 1 = bottom), so the PDF editor can sit the
-- signature on a line with loops and tails below it. Optional: without it, each device remembers the setting.
alter table public.firm_settings add column if not exists signature_baseline numeric
  check (signature_baseline is null or (signature_baseline >= 0 and signature_baseline <= 1));
