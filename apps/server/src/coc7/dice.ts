import { randomInt } from 'node:crypto';
export type DamageTerm = {
    sign: number;
    count: number;
    sides: number;
    constant: number;
    db: boolean;
    half: boolean;
    term: string;
};
function numericTerms(text: string, db = false, half = false): DamageTerm[] {
    if (!/^[+-]?(?:\d{0,2}D\d{1,3}|\d{1,4})(?:[+-](?:\d{0,2}D\d{1,3}|\d{1,4})){0,5}$/.test(text))
        throw new Error('伤害仅支持有界骰式、整数和 DB，如 2D3+DB、1D6+1、1D4+半DB。');
    return text.match(/[+-]?[^+-]+/g)!.map(term => {
        const sign = term[0] === '-' ? -1 : 1, value = term.replace(/^[+-]/, '');
        const [a, b] = value.split('D');
        const count = b ? Number(a || 1) : 0, sides = b ? Number(b) : 0;
        if (b && (count < 1 || count > 20 || sides < 2 || sides > 100))
            throw new Error('伤害每项支持 1～20 枚 D2～D100。');
        return { sign, count, sides, constant: b ? 0 : Number(a), db, half, term };
    });
}
export function parseDamage(expression: string, damageBonus = '0'): DamageTerm[] {
    const text = expression.toUpperCase().replace(/\s/g, '');
    if (!text || text.length > 100 || !/^[+\-\dD半B]+$/.test(text))
        throw new Error('伤害公式含不支持的符号。');
    const parts = text.match(/[+-]?[^+-]+/g)!;
    if (parts.length > 6 || parts.join('') !== text)
        throw new Error('伤害公式最多六项，不能含连续运算符。');
    return parts.flatMap(term => {
        const sign = term[0] === '-' ? -1 : 1, value = term.replace(/^[+-]/, '');
        if (value === 'DB' || value === '半DB') {
            if (!damageBonus.trim())
                throw new Error('请先填写伤害加值。');
            return numericTerms(damageBonus.toUpperCase().replace(/\s/g, ''), true, value === '半DB').map(t => ({ ...t, sign: t.sign * sign }));
        }
        return numericTerms(term);
    });
}
export function rollDamage(expression: string, damageBonus = '', die = (s: number) => randomInt(1, s + 1), mode: 'normal' | 'maximum' | 'impale' = 'normal') {
    const terms = parseDamage(expression, damageBonus);
    let total = 0;
    const details = terms.map(t => {
        const dice = Array.from({ length: t.count }, () => mode === 'maximum' || mode === 'impale' && t.db ? t.sides : die(t.sides));
        let value = t.constant + dice.reduce((a, b) => a + b, 0);
        if (mode === 'impale' && !t.db && t.sign > 0)
            value += t.count * t.sides + t.constant;
        if (t.half)
            value = Math.floor(value / 2);
        total += t.sign * value;
        return { term: (t.db ? 'DB:' : '') + t.term, dice };
    });
    return { expression: expression.toUpperCase().replace(/\s/g, ''), total: Math.max(0, total), details };
}
export function customDice(count: number, sides: number, die = (s: number) => randomInt(1, s + 1)) {
    if (!Number.isInteger(count) || count < 1 || count > 100 || !Number.isInteger(sides) || sides < 2 || sides > 1000)
        throw new Error('请选择 1～100 枚 D2～D1000。');
    const results = Array.from({ length: count }, () => die(sides));
    return { kind: 'custom' as const, count, sides, results, total: results.reduce((a, b) => a + b, 0), expression: `${count}D${sides}` };
}
