import { INSTRUCTOR, ADMIN } from './crypto.ts';

/**
 * Role decisions use only the signed roles claim and exact LTI role URIs.
 *
 * Canvas describes a teaching assistant with TWO roles: the TeachingAssistant
 * sub-role and the plain Instructor role. Checking for Instructor alone would
 * therefore treat every teaching assistant as a course instructor.
 */
export const LEARNER = 'http://purl.imsglobal.org/vocab/lis/v2/membership#Learner';
const TEACHING_ASSISTANT = new Set([
  'http://purl.imsglobal.org/vocab/lis/v2/membership/instructor#teachingassistant',
  'http://purl.imsglobal.org/vocab/lis/v2/membership#teachingassistant'
]);
const TEST_USER = 'http://purl.imsglobal.org/vocab/lti/system/person#TestUser';

export type LaunchRole = 'instructor'|'teaching_assistant'|'administrator'|'test_student'|'learner'|'other';

function roleList(raw:unknown):string[] {
  return Array.isArray(raw) ? raw.filter((r):r is string=>typeof r==='string') : [];
}
export function isTeachingAssistant(raw:unknown):boolean {
  // Canvas has used both capitalizations of the "Instructor" path segment.
  return roleList(raw).some(r=>TEACHING_ASSISTANT.has(r.toLowerCase()));
}
export type StaffAccess = 'instructor'|'teaching_assistant';
/**
 * Which instructor-page access do these roles allow? A teaching assistant is
 * reported as one, never as an instructor: the course's own setting then decides.
 */
export function staffAccess(raw:unknown,restrictedPilot:boolean):StaffAccess|null {
  const roles=roleList(raw);
  if(isTeachingAssistant(roles))return 'teaching_assistant';
  if(roles.includes(INSTRUCTOR) || (!restrictedPilot && roles.includes(ADMIN)))return 'instructor';
  return null;
}
/** One label per launch, for reports. It never grants anything. */
export function launchRole(raw:unknown):LaunchRole {
  const roles=roleList(raw);
  if(roles.includes(TEST_USER))return 'test_student';
  if(isTeachingAssistant(roles))return 'teaching_assistant';
  if(roles.includes(INSTRUCTOR))return 'instructor';
  if(roles.includes(LEARNER))return 'learner';
  if(roles.includes(ADMIN))return 'administrator';
  return 'other';
}
