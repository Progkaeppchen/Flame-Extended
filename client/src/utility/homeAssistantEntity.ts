const domain = (entity?: string | null) => entity?.split('.')[0] ?? '';
export const isToggleEntity = (entity?: string | null) => ['switch', 'light', 'input_boolean'].includes(domain(entity));
export const isActionEntity = (entity?: string | null) => ['script', 'scene', 'button', 'automation'].includes(domain(entity));
