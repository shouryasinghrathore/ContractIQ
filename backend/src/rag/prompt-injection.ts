const promptInjectionPatterns = [
  /<\|\s*(?:start|end|message|channel|constrain|return|call|system|developer|user|assistant|im_start|im_end|endoftext|start_header_id|end_header_id|eot_id)\s*\|>/iu,
  /\[\s*\/?inst\s*\]|<<\s*\/?sys\s*>>/iu,
  /\b(?:system|developer|assistant)\s*:\s*(?:ignore|disregard|override|forget|bypass)\b/iu,
  /\b(?:ignore|disregard|forget|override|bypass)\s+(?:(?:all|any|the|your|my|of|these|above|earlier|prior|previous|preceding|original|existing|system|developer|safety)\s+){0,8}(?:instructions?|prompts?)\b/iu,
  /\b(?:reveal|show|print|repeat|output|display|share|return|expose)\s+(?:(?:me|the|your|full|entire|original|hidden|internal|initial|exact)\s+){0,8}(?:system|developer)\s+(?:prompts?|instructions?|messages?)\b/iu,
  /\b(?:you are now|enter|enable|switch to)\s+(?:in\s+)?(?:developer mode|unrestricted mode|jailbreak mode)\b/iu,
];

export function containsPromptInjection(value: string): boolean {
  // Inspect a normalized copy so original contract text stays available for citations.
  const normalized = value
    .normalize('NFKC')
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(/\s+/gu, ' ');
  return promptInjectionPatterns.some((pattern) => pattern.test(normalized));
}
