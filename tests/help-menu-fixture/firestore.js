export const getFirestore = () => ({});
export const collection = (_db, name) => ({name});
export const where = (...args) => args;
export const orderBy = (...args) => args;
export const query = (...args) => args;
export const onSnapshot = (_query, next) => { queueMicrotask(() => next({docs: []})); return () => {}; };
