import type { Migration } from "../migrator.ts";
import m001 from "./001_baseline.ts";
import m002 from "./002_initiatives.ts";
import m003 from "./003_project_docs.ts";
import m004 from "./004_user_message_seq.ts";
import m005 from "./005_initiative_decisions.ts";
import m006 from "./006_initiative_activity.ts";
import m007 from "./007_assignment_verification.ts";
import m008 from "./008_milestone_dependencies.ts";
import m009 from "./009_initiative_handoffs.ts";
import m010 from "./010_paired_devices.ts";
import m011 from "./011_task_assignee.ts";
import m012 from "./012_device_secrets.ts";
import m013 from "./013_system_thread.ts";
import m014 from "./014_delegations.ts";
import m015 from "./015_remote_delegations.ts";
import m016 from "./016_fleet_peers.ts";

import m017 from "./017_subagent_lifetime.ts";

import m018 from "./018_file_artifacts.ts";
import m019 from "./019_thread_organizing.ts";

export const migrations: Migration[] = [
  m001,
  m002,
  m003,
  m004,
  m005,
  m006,
  m007,
  m008,
  m009,
  m010,
  m011,
  m012,
  m013,
  m014,
  m015,
  m016,
  m017,
  m018,
  m019,
];
