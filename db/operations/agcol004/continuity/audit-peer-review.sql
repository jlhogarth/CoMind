-- Aggregate only. Missing observations stay visible.
select d.display_name,
 count(e.source_event) filter(where not e.reverse_check) as forward,
 count(e.source_event) filter(where e.reverse_check) as reverse_only,
 count(o.source_event) filter(where o.failures=0 and o.successes>0) as healthy,
 count(o.source_event) filter(where o.failures>=3) as held,
 count(o.source_event) filter(where o.checks>=2 and o.mean_ms is not null) as calibrated,
 min(o.last_success) as oldest_success, sum(o.checks) as checks
from agcol004.duty_matrix d left join agcol004.review_edges e on d.profile_id=e.requester
left join agcol004.peer_observation o using(requester,responder,source_event)
group by d.display_name order by 1;
