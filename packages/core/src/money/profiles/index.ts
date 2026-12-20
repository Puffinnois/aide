// CSV bank profiles (spec §7.3): inference for an unknown file, matching a file to a saved or
// shipped profile by its header, and the shipped community profiles.
export { CONFIDENT, inferCsvProfile, inferDateFormat, inferDecimalSeparator, type InferOptions, type InferResult } from './infer.js'
export {
  loadShippedProfiles,
  repositoryProfilesDir,
  ShippedProfileFileSchema,
  syncShippedProfiles,
  type LoadedProfiles,
  type ProfileProblem,
  type ShippedProfile,
  type ShippedProfileFile,
} from './loader.js'
export { csvHeaderSignatures, matchCsvProfile, previewCsvWith, readCsvStatement, type ReadCsvOptions, type ReadCsvResult } from './match.js'
export { readHeaderCell, type HeaderReading, type HeaderRole } from './vocabulary.js'
