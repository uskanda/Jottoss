/**
 * 重なった読み込みの、結果を当てる順を守る。
 * 後から頼んだ結果を当てた後は、先に頼んだ結果を捨てる。後の分が失敗することもあるので、頼んだだけでは先の分を捨てない。
 */
export function createReadOrder() {
  let asked = 0;
  let applied = 0;
  return {
    /** 読み込みを始める。 */
    start() {
      const mine = ++asked;
      const isStale = () => mine < applied;
      return {
        isStale,
        /** 当ててよければ true を返し、当てたことを覚える。 */
        apply() {
          if (isStale()) return false;
          applied = mine;
          return true;
        },
      };
    },
    /** 絞り込みを変えたときに呼ぶ。それまでに頼んだ分をすべて捨てる。 */
    reset() {
      applied = ++asked;
    },
  };
}
