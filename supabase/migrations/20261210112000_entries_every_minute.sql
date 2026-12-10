-- discover-repos now mirrors the official Seoul entries, so run it every minute instead of every 5.
select cron.schedule(
  'discover-entries-every-minute',
  '* * * * *',
  (select command from cron.job where jobname = 'discover-repos-every-5-min')
);
select cron.unschedule('discover-repos-every-5-min');
