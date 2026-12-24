DROP TRIGGER IF EXISTS trg_project_members_owner_consistency ON project_members;
DROP TRIGGER IF EXISTS trg_projects_owner_consistency ON projects;
DROP TABLE IF EXISTS project_members;
DROP TABLE IF EXISTS projects;
DROP FUNCTION IF EXISTS enforce_project_owner_consistency();
DROP FUNCTION IF EXISTS verify_single_project_owner_consistency(INTEGER);
