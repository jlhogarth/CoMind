select cron.schedule('foundry648-test-rehearsal','* * * * *',$job$
  set local role f648_runner;
  select foundry648.step();
  set local role f648_tester;
  select foundry648.step();
  reset role;
$job$);
