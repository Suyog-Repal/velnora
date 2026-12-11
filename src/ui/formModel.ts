export function validPersonName(name: string) {
  return name.trim().length > 0;
}

export function validGroupDraft(name: string, memberCount: number) {
  return validPersonName(name) && memberCount > 0;
}

export function validExpectedDraft(person: string, amount: string) {
  const rupees = Number(amount);
  return validPersonName(person) && Number.isFinite(rupees) && Math.round(rupees * 100) > 0;
}
