import type { JSX } from "@solidjs/web";

type Stretchy = JSX.IntrinsicElements["mo"]["stretchy"];
export const remove: Stretchy = false;
export const explicitFalse: Stretchy = "false";
export const explicitTrue: Stretchy = "true";

declare const flag: () => boolean;

export const removeOperator = <mo stretchy={false}>(</mo>;
export const fixedOperator = <mo stretchy="false">(</mo>;
export const reactiveOperator = <mo stretchy={flag() ? "true" : "false"}>(</mo>;

// @ts-expect-error true is not an enumerated MathML state or removal value
export const invalidTrue = <mo stretchy={true}>(</mo>;
// @ts-expect-error bare attributes are equivalent to true, not the string "true"
export const invalidBare = <mo stretchy>(</mo>;
// @ts-expect-error the empty string is not an enumerated MathML state
export const invalidEmpty = <mo stretchy="">(</mo>;
// @ts-expect-error a general boolean can be true; literal false remains valid
export const invalidBoolean = <mo stretchy={flag()}>(</mo>;
