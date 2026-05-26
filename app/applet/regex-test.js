const r1 = /\\"/g;
console.log('r1 matches \":', r1.test('{\\"type\\"}'));
console.log('r1 source:', r1.source);

const s = '{\\"type\\"}';
console.log('Original s:', s);
console.log('Replaced s:', s.replace(r1, '"'));
