"use client";

import type { CSSProperties, ComponentType } from "react";
import { cn } from "@/lib/utils";

import chatPng from "@/assets/icons/chat.png";
import canvasPng from "@/assets/icons/canvas.png";
import graphPng from "@/assets/icons/graph.png";
import filesPng from "@/assets/icons/files.png";
import codePng from "@/assets/icons/code.png";
import gitPng from "@/assets/icons/git.png";
import trajectoryPng from "@/assets/icons/trajectory.png";
import tasksPng from "@/assets/icons/tasks.png";
import searchPng from "@/assets/icons/search.png";
import settingsPng from "@/assets/icons/settings.png";
import newFilePng from "@/assets/icons/new-file.png";
import newFolderPng from "@/assets/icons/new-folder.png";
import openFilePng from "@/assets/icons/open-file.png";
import savePng from "@/assets/icons/save.png";
import downloadPng from "@/assets/icons/download.png";
import uploadPng from "@/assets/icons/upload.png";
import deletePng from "@/assets/icons/delete.png";
import editPng from "@/assets/icons/edit.png";
import copyPng from "@/assets/icons/copy.png";
import cutPng from "@/assets/icons/cut.png";
import pastePng from "@/assets/icons/paste.png";
import undoPng from "@/assets/icons/undo.png";
import redoPng from "@/assets/icons/redo.png";
import runPng from "@/assets/icons/run.png";
import stopPng from "@/assets/icons/stop.png";
import pausePng from "@/assets/icons/pause.png";
import restartPng from "@/assets/icons/restart.png";
import terminalPng from "@/assets/icons/terminal.png";
import buildPng from "@/assets/icons/build.png";
import deployPng from "@/assets/icons/deploy.png";
import databasePng from "@/assets/icons/database.png";
import serverPng from "@/assets/icons/server.png";
import cloudPng from "@/assets/icons/cloud.png";
import networkPng from "@/assets/icons/network.png";
import securityPng from "@/assets/icons/security.png";
import authPng from "@/assets/icons/auth.png";
import lockPng from "@/assets/icons/lock.png";
import unlockPng from "@/assets/icons/unlock.png";
import previewPng from "@/assets/icons/preview.png";
import hidePng from "@/assets/icons/hide.png";
import layoutPng from "@/assets/icons/layout.png";
import splitPng from "@/assets/icons/split.png";
import panelPng from "@/assets/icons/panel.png";
import minimizePng from "@/assets/icons/minimize.png";
import maximizePng from "@/assets/icons/maximize.png";
import closePng from "@/assets/icons/close.png";
import pinPng from "@/assets/icons/pin.png";
import unpinPng from "@/assets/icons/unpin.png";
import menuPng from "@/assets/icons/menu.png";
import morePng from "@/assets/icons/more.png";
import warningPng from "@/assets/icons/warning.png";
import errorPng from "@/assets/icons/error.png";
import successPng from "@/assets/icons/success.png";
import infoPng from "@/assets/icons/info.png";
import helpPng from "@/assets/icons/help.png";
import favoritePng from "@/assets/icons/favorite.png";
import starPng from "@/assets/icons/star.png";
import bookmarkPng from "@/assets/icons/bookmark.png";
import historyPng from "@/assets/icons/history.png";
import filterPng from "@/assets/icons/filter.png";
import layersPng from "@/assets/icons/layers.png";
import flowPng from "@/assets/icons/flow.png";
import structurePng from "@/assets/icons/structure.png";
import extensionsPng from "@/assets/icons/extensions.png";
import aiPng from "@/assets/icons/ai.png";
import modelsPng from "@/assets/icons/models.png";
import toolsPng from "@/assets/icons/tools.png";
import analyticsPng from "@/assets/icons/analytics.png";
import consolePng from "@/assets/icons/console.png";
import profilePng from "@/assets/icons/profile.png";
import themeDarkPng from "@/assets/icons/theme-dark.png";
import themeLightPng from "@/assets/icons/theme-light.png";
import displayPng from "@/assets/icons/display.png";
import mobilePng from "@/assets/icons/mobile.png";
import pluginPng from "@/assets/icons/plugin.png";
import marketplacePng from "@/assets/icons/marketplace.png";
import externalLinkPng from "@/assets/icons/external-link.png";
import sharePng from "@/assets/icons/share.png";
import importPng from "@/assets/icons/import.png";
import exportPng from "@/assets/icons/export.png";

/* Every cell of the sprite sheet, keyed by the caption printed under it. */
export const AQ_ICON_SOURCES = {
  chat: chatPng,
  canvas: canvasPng,
  graph: graphPng,
  files: filesPng,
  code: codePng,
  git: gitPng,
  trajectory: trajectoryPng,
  tasks: tasksPng,
  search: searchPng,
  settings: settingsPng,
  "new-file": newFilePng,
  "new-folder": newFolderPng,
  "open-file": openFilePng,
  save: savePng,
  download: downloadPng,
  upload: uploadPng,
  delete: deletePng,
  edit: editPng,
  copy: copyPng,
  cut: cutPng,
  paste: pastePng,
  undo: undoPng,
  redo: redoPng,
  run: runPng,
  stop: stopPng,
  pause: pausePng,
  restart: restartPng,
  terminal: terminalPng,
  build: buildPng,
  deploy: deployPng,
  database: databasePng,
  server: serverPng,
  cloud: cloudPng,
  network: networkPng,
  security: securityPng,
  auth: authPng,
  lock: lockPng,
  unlock: unlockPng,
  preview: previewPng,
  hide: hidePng,
  layout: layoutPng,
  split: splitPng,
  panel: panelPng,
  minimize: minimizePng,
  maximize: maximizePng,
  close: closePng,
  pin: pinPng,
  unpin: unpinPng,
  menu: menuPng,
  more: morePng,
  warning: warningPng,
  error: errorPng,
  success: successPng,
  info: infoPng,
  help: helpPng,
  favorite: favoritePng,
  star: starPng,
  bookmark: bookmarkPng,
  history: historyPng,
  filter: filterPng,
  layers: layersPng,
  flow: flowPng,
  structure: structurePng,
  extensions: extensionsPng,
  ai: aiPng,
  models: modelsPng,
  tools: toolsPng,
  analytics: analyticsPng,
  console: consolePng,
  profile: profilePng,
  "theme-dark": themeDarkPng,
  "theme-light": themeLightPng,
  display: displayPng,
  mobile: mobilePng,
  plugin: pluginPng,
  marketplace: marketplacePng,
  "external-link": externalLinkPng,
  share: sharePng,
  import: importPng,
  export: exportPng,
} as const;

export type AqIconName = keyof typeof AQ_ICON_SOURCES;

export const AQ_ICON_NAMES = Object.keys(AQ_ICON_SOURCES) as AqIconName[];

const COLOR_BADGE_ICONS = new Set<AqIconName>(["error", "success", "info"]);

export interface AqIconProps {
  size?: number | string;
  strokeWidth?: number | string;
  className?: string;
  style?: CSSProperties;
  title?: string;
  "aria-hidden"?: boolean | "true" | "false";
  "aria-label"?: string;
}

export type AqIconComponent = ComponentType<AqIconProps>;

export function AqIcon({
  name,
  size = 16,
  className,
  style,
  title,
  slashed = false,
  "aria-hidden": ariaHidden,
  "aria-label": ariaLabel,
}: AqIconProps & { name: AqIconName; slashed?: boolean }) {
  const px = typeof size === "number" ? `${size}px` : size;
  const isColorBadge = COLOR_BADGE_ICONS.has(name);
  const hidden = ariaLabel ? false : (ariaHidden ?? true);

  return (
    <span
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={hidden || undefined}
      title={title}
      data-aq-icon={name}
      style={{ width: px, height: px, ...style }}
      className={cn("aq-icon relative", slashed && "aq-icon-slashed", className)}
    >
      <img
        src={AQ_ICON_SOURCES[name]}
        alt=""
        aria-hidden="true"
        draggable={false}
        className={cn("aq-icon-img", isColorBadge ? "aq-icon-color" : "aq-icon-mono")}
      />
    </span>
  );
}

function makeIcon(name: AqIconName, slashed = false): AqIconComponent {
  const Comp: AqIconComponent = (props) => <AqIcon name={name} slashed={slashed} {...props} />;
  Comp.displayName = `AqIcon(${name}${slashed ? ":off" : ""})`;
  return Comp;
}

/* ------------------------------------------------------------------
   Semantic aliases used by the interface. The sheet has no drawing of
   a paperclip, microphone, cursor, hand or magnifier-with-plus, so the
   handful of places that need those keep using Lucide geometry.
   ------------------------------------------------------------------ */

/* Surfaces & workspace */
export const ChatIcon = makeIcon("chat");
export const CanvasIcon = makeIcon("canvas");
export const GraphIcon = makeIcon("graph");
export const FilesIcon = makeIcon("files");
export const CodeIcon = makeIcon("code");
export const GitIcon = makeIcon("git");
export const WorkflowsIcon = makeIcon("flow");
export const TrajectoryIcon = makeIcon("trajectory");
export const TasksIcon = makeIcon("tasks");
export const ModelsIcon = makeIcon("models");
export const SettingsIcon = makeIcon("settings");

/* AI, composer & execution */
export const AgentIcon = makeIcon("profile");
export const ReasoningIcon = makeIcon("models");
export const SparkleIcon = makeIcon("ai");
export const SendIcon = makeIcon("upload");
export const StopIcon = makeIcon("stop");
export const PlayIcon = makeIcon("run");
export const AttachIcon = makeIcon("open-file");
export const TerminalIcon = makeIcon("terminal");
export const RunIcon = makeIcon("run");
export const PauseIcon = makeIcon("pause");
export const BuildIcon = makeIcon("build");
export const DeployIcon = makeIcon("deploy");

/* Navigation & item actions */
export const SearchIcon = makeIcon("search");
export const CommandIcon = makeIcon("console");
export const PlusIcon = makeIcon("new-file");
export const NewFileIcon = makeIcon("new-file");
export const NewFolderIcon = makeIcon("new-folder");
export const CloseIcon = makeIcon("close");
export const CheckIcon = makeIcon("success");
export const CopyIcon = makeIcon("copy");
export const CutIcon = makeIcon("cut");
export const PasteIcon = makeIcon("paste");
export const EditIcon = makeIcon("edit");
export const TrashIcon = makeIcon("delete");
export const PinIcon = makeIcon("pin");
export const PinOffIcon = makeIcon("unpin");
export const RefreshIcon = makeIcon("restart");
export const SaveIcon = makeIcon("save");
export const DownloadIcon = makeIcon("download");
export const UploadIcon = makeIcon("upload");

/* History, checkpoints & git operations */
export const UndoIcon = makeIcon("undo");
export const RedoIcon = makeIcon("redo");
export const HistoryIcon = makeIcon("history");
export const CheckpointIcon = makeIcon("bookmark");
export const BookmarkIcon = makeIcon("bookmark");
export const DiffIcon = makeIcon("split");
export const CommitIcon = makeIcon("save");
export const ForkIcon = makeIcon("share");
export const StageIcon = makeIcon("new-file");
export const UnstageIcon = makeIcon("undo");

/* Shell layout, filtering & theme */
export const SidebarIcon = makeIcon("layout");
export const LayoutIcon = makeIcon("layout");
export const InspectorIcon = makeIcon("panel");
export const PanelIcon = makeIcon("panel");
export const SplitIcon = makeIcon("split");
export const MoreIcon = makeIcon("more");
export const MoreVerticalIcon = makeIcon("more");
export const MenuIcon = makeIcon("menu");
export const MinimizeIcon = makeIcon("minimize");
export const MaximizeIcon = makeIcon("maximize");
export const UnpinIcon = makeIcon("unpin");
export const FilterIcon = makeIcon("filter");
export const SlidersIcon = makeIcon("filter");
export const SunIcon = makeIcon("theme-light");
export const MoonIcon = makeIcon("theme-dark");
export const EyeIcon = makeIcon("preview");
export const EyeOffIcon = makeIcon("hide");

/* Security, status badges & canvas navigation */
export const ShieldIcon = makeIcon("security");
export const SecurityIcon = makeIcon("security");
export const WarningIcon = makeIcon("warning");
export const ErrorIcon = makeIcon("error");
export const SuccessIcon = makeIcon("success");
export const InfoIcon = makeIcon("info");
export const HelpIcon = makeIcon("help");
export const StarIcon = makeIcon("star");
export const FavoriteIcon = makeIcon("favorite");
export const TargetIcon = makeIcon("graph");
export const FitIcon = makeIcon("maximize");
export const AutoLayoutIcon = makeIcon("layers");

/* File system, bundles & integrations */
export const FolderIcon = makeIcon("files");
export const FolderOpenIcon = makeIcon("open-file");
export const FileIcon = makeIcon("open-file");
export const NoteIcon = makeIcon("open-file");
export const ArchiveIcon = makeIcon("layers");
export const LayersIcon = makeIcon("layers");
export const ExportIcon = makeIcon("export");
export const ImportIcon = makeIcon("import");
export const LinkIcon = makeIcon("external-link");
export const ExternalLinkIcon = makeIcon("external-link");
export const ShareIcon = makeIcon("share");
export const McpIcon = makeIcon("plugin");
export const PluginIcon = makeIcon("plugin");
export const ExtensionsIcon = makeIcon("extensions");
export const MarketplaceIcon = makeIcon("marketplace");

/* Capabilities, security, identity & data */
export const ToolsIcon = makeIcon("tools");
export const GlobeIcon = makeIcon("network");
export const NetworkIcon = makeIcon("network");
export const ServerIcon = makeIcon("server");
export const CloudIcon = makeIcon("cloud");
export const KeyIcon = makeIcon("auth");
export const LockIcon = makeIcon("lock");
export const UnlockIcon = makeIcon("unlock");
export const UserIcon = makeIcon("profile");
export const ProfileIcon = makeIcon("profile");
export const UsersIcon = makeIcon("structure");
export const StructureIcon = makeIcon("structure");
export const DatabaseIcon = makeIcon("database");
export const ImageAssetIcon = makeIcon("display");
export const DisplayIcon = makeIcon("display");
export const MobileIcon = makeIcon("mobile");
export const ClockIcon = makeIcon("history");
export const FlowIcon = makeIcon("flow");
export const AiIcon = makeIcon("ai");
export const AnalyticsIcon = makeIcon("analytics");
export const ConsoleIcon = makeIcon("console");
export const ThemeDarkIcon = makeIcon("theme-dark");
export const ThemeLightIcon = makeIcon("theme-light");
