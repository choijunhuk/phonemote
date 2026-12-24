/** What a score sheet writes for each ball of one frame: X, /, - or the number. */
export function frameMarks(balls: readonly number[]): string[] {
  let standing = 10;
  let fresh = true;
  return balls.map((down) => {
    const cleared = down === standing;
    const mark = cleared ? (fresh ? 'X' : '/') : down === 0 ? '-' : String(down);
    standing = cleared ? 10 : standing - down;
    fresh = cleared;
    return mark;
  });
}
