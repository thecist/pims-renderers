/** Static mirror of the supported JSON Schema subset. Names without a concrete
 * schema stay unknown. The host still validates every actual operation. */
type RequiredKeys<S> = S extends {required:readonly (infer K)[]} ? K : never;
export type ValueOf<S> =
  S extends {enum: readonly (infer Item)[]} ? Item :
  S extends {type:'string'} ? string :
  S extends {type:'integer'|'number'} ? number :
  S extends {type:'boolean'} ? boolean :
  S extends {type:'null'} ? null :
  S extends {type:'array',items:infer Item} ? ValueOf<Item>[] :
  S extends {type:'object',properties:infer P extends object}
    ? { [K in keyof P as K extends RequiredKeys<S> ? K : never]-?: ValueOf<P[K]> } &
      { [K in keyof P as K extends RequiredKeys<S> ? never : K]?: ValueOf<P[K]> }
    : unknown;
export type ActionInputs<P extends object> = { [K in keyof P]:ValueOf<P[K]> };
