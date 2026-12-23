export const newId = () => crypto.randomUUID();

export const newCode = () => crypto.randomUUID().replaceAll('-', '').slice(0, 20);
