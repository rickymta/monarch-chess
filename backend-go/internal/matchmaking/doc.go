// Package matchmaking holds the Redis sorted-set pools per (time control,
// rated), MatchmakingService and the leader-only pairing worker, whose Elo
// window widens with waiting time.
package matchmaking
