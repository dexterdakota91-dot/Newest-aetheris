const str = String.raw`{\"type\": \"decision\", \"message\": \"Finalizing the technical design of the MVP.\"}`;
console.log('Original:::', str);
let dataStr = str;

if (dataStr.includes('\\"')) {
  dataStr = dataStr.replace(/\\"/g, '"');
}

console.log('Fixed:::', dataStr);
const data = require('./firebase-applet-config.json');
console.log(data.projectId, data.firestoreDatabaseId);
