begin;
insert into foundry648.chist_observation(task_id,revision,observed) values ('e60a9791-113b-48aa-8381-d6502e1235c8','d59c6340933e7498094095e7ff1d136a34634129','{"a/EU":["I withdraw approval for EU deployment because costs might rise."],"a/UK":["We approved UK deployment.","If the audit fails, I withdraw approval for UK deployment."],"a/S3":[],"b/EU":["We approved EU deployment."],"b/UK":["We approved UK deployment."]}') on conflict do nothing;
set local role agcol004_cc67411c1da04b158c8a4d4d7533bc7c;
select foundry648.evaluate_chist_brief();
select foundry648.evaluate_chist_brief();
reset role;
select count(*) as verdicts,bool_and(passed) as passed from foundry648.chist_verdict;
rollback;