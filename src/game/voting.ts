import {
  playerAt,
  type Ballot,
  type PlayerState,
  type SeatId,
  type SeatVoteCount,
  type VoteRecord,
} from './state.ts'

/** 某个玩家可以投的对象：所有存活且不是自己的玩家，按座位号升序；已出局玩家没有候选人。 */
export function getVoteCandidates(
  players: readonly PlayerState[],
  voter: SeatId,
): SeatId[] {
  const voterPlayer = players.find((player) => player.seat === voter)
  if (!voterPlayer || !voterPlayer.alive) return []
  return players
    .filter((player) => player.alive && player.seat !== voter)
    .map((player) => player.seat)
    .sort((a, b) => a - b)
}

export interface ResolvedVoteRound {
  readonly record: VoteRecord
  /** 出局玩家已标记为 alive=false 的新玩家列表；平票时无人出局，仅返回副本。 */
  readonly players: readonly PlayerState[]
}

/**
 * 在所有存活玩家都投完票后结算一轮：
 * - 最高票唯一：该玩家出局；
 * - 最高票并列（平票）：无人出局；
 * - 返回完整的本轮公开记录（选票按投票人座位号排序）。
 */
export function resolveVoteRound(
  round: number,
  players: readonly PlayerState[],
  ballots: readonly Ballot[],
): ResolvedVoteRound {
  const candidates = players
    .filter((player) => player.alive)
    .map((player) => player.seat)
    .sort((a, b) => a - b)
  if (candidates.length === 0) {
    throw new Error('没有存活的玩家，无法结算投票')
  }

  const counts = new Map<SeatId, number>(candidates.map((seat) => [seat, 0]))
  for (const ballot of ballots) {
    const current = counts.get(ballot.target)
    if (current === undefined) {
      throw new Error(`选票目标 ${ballot.target} 号不在候选人中`)
    }
    counts.set(ballot.target, current + 1)
  }

  const tally: SeatVoteCount[] = candidates.map((seat) => ({
    seat,
    votes: counts.get(seat) ?? 0,
  }))
  const maxVotes = Math.max(...tally.map((entry) => entry.votes))
  const topSeats = tally
    .filter((entry) => entry.votes === maxVotes)
    .map((entry) => entry.seat)
  const tie = topSeats.length > 1
  const outSeat = tie ? null : topSeats[0]
  const outPlayer = outSeat === null ? null : playerAt(players, outSeat)

  const record: VoteRecord = {
    round,
    voterCount: candidates.length,
    ballots: [...ballots]
      .sort((a, b) => a.voter - b.voter)
      .map((ballot) => ({ voter: ballot.voter, target: ballot.target })),
    tally,
    topSeats,
    outSeat,
    outRoleId: outPlayer ? outPlayer.roleId : null,
    tie,
  }

  const nextPlayers =
    outSeat === null
      ? [...players]
      : players.map((player) =>
          player.seat === outSeat ? { ...player, alive: false } : player,
        )

  return { record, players: nextPlayers }
}
