import { serverTimestamp } from "firebase/firestore";
const sanitizeForFirestore = (val: any, parentIsArray = false): any => {
    if (val === undefined || val === null) return null;
    if (Array.isArray(val)) {
      if (parentIsArray) {
        return val.length > 0 ? sanitizeForFirestore(val[0], true) : null;
      }
      return val.map(item => sanitizeForFirestore(item, true)).filter(i => i !== null);
    }
    if (typeof val === 'object') {
      if (val._methodName || (val.constructor && val.constructor.name !== 'Object' && val.constructor.name !== 'Array')) {
        return val;
      }
      const cleaned: any = {};
      for (const [k, v] of Object.entries(val)) {
        cleaned[k] = sanitizeForFirestore(v, false);
      }
      return cleaned;
    }
    return val;
}
const projectData: any = {
uid: "ArEstwFqXzgJdb87SK87crybz7S2",
name: "Test",
status: 'ideation' as const,
healthScore: 100,
revenue: 0,
growth: 0,
createdAt: { _methodName: "serverTimestamp" },
agents: [],
tasks: [],
logs: [{
    id: "123",
    timestamp: "2023-01-01",
    type: 'success',
    message: `Project initialized`
}]
};
console.log(JSON.stringify(sanitizeForFirestore(projectData), null, 2));
