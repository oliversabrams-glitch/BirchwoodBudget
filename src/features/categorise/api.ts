/** CONTRACT (Wave 0). Owned by the Categorisation lane (B). Other lanes import this; signatures are fixed. */
export { suggestCategories, type CategorySuggestion } from './engine';
export { recordCorrection, recordCorrectionWithRule, applyRuleToSimilar } from './learning';
export { ensureDefaults, addCategory, updateCategory, archiveCategory, moveCategory, listCategories, listCategoryTree } from './categories-repo';
export { listRules, createRule, updateRule, setRuleActive, moveRule } from './rules-repo';
export { listReviewQueue, resolveReviewItem, queueForReview, countOpenReview, type ReviewItem } from './review';
export { listTags, createTag, updateTag, deleteTag, tagTransaction, untagTransaction, listTagsForTransaction, type Tag } from './tags';
export { proposeRule, applyApprovedRuleProposal } from './proposals';
export { normaliseMerchant } from './matcher';
