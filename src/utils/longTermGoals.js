export const LONG_TERM_GOAL = "long_term";
export const LONG_TERM_ADJUSTMENT_NOTICE =
  "Tu psicólogo puede ajustar esta meta contigo a medida que avanza la terapia.";

export const isLongTermGoal = (goal) => goal?.goalType === LONG_TERM_GOAL;
export const goalStatusLabel = (status) => status === "achieved" ? "Lograda" : "En curso";

export function previousGoalVersions(goal) {
  return (goal?.progressHistory || [])
    .filter((entry) => Number.isInteger(entry.version) && entry.version < goal.version)
    .sort((first, second) => second.version - first.version);
}
