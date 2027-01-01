-- Archive instead of remove: an officer's removal of an approved member
-- keeps them in the guild's Archive, where an officer can reinstate them.
ALTER TYPE "MembershipStatus" ADD VALUE 'ARCHIVED';
