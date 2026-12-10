export function payeeInitials(name: string): string {
  const words = name.trim().split(/\s+/u);
  const firstLetter = (word: string) => word.match(/\p{L}/u)?.[0].toUpperCase() ?? '';
  const first = firstLetter(words[0]);
  return words.length === 1 ? first : first + firstLetter(words[words.length - 1]);
}

const avatarTints = [
  { light: ['#EEE5FA', '#624095'], dark: ['#382953', '#D7BBFF'] },
  { light: ['#DEF3E5', '#23643A'], dark: ['#203E2D', '#A1DDB4'] },
  { light: ['#FAEBDD', '#894516'], dark: ['#482F20', '#F8BE8D'] },
  { light: ['#E2EEFD', '#285891'], dark: ['#223955', '#ABCFFF'] },
  { light: ['#F9E3EE', '#8B3D65'], dark: ['#48273B', '#F4B0D4'] },
  { light: ['#DAF2EF', '#22655F'], dark: ['#1D3D3A', '#9BDDD5'] },
] as const;

export function payeeAvatarTint(name: string, dark: boolean): readonly [string, string] {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (Math.imul(31, hash) + name.charCodeAt(i)) >>> 0;
  }
  return avatarTints[hash % avatarTints.length][dark ? 'dark' : 'light'];
}
