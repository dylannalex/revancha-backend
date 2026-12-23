CREATE TRIGGER match_events_no_update BEFORE UPDATE ON match_events
BEGIN
  SELECT RAISE(ABORT, 'match history is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER match_events_no_delete BEFORE DELETE ON match_events
BEGIN
  SELECT RAISE(ABORT, 'match history is immutable');
END;
