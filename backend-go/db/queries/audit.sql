-- name: InsertAuditLog :exec
INSERT INTO admin_audit_log (id, actor_id, action, target_type, target_id, before, after, reason, ip, created_at)
VALUES (@id, @actor_id, @action, @target_type, @target_id, @before, @after, @reason, @ip, @created_at);
