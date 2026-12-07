// Icons from Google's Material Symbols (Rounded, weight 400; Apache License 2.0), from the @material-symbols/svg-400
// package. Each SVG is bundled as text by esbuild (ui/build.mjs), so only the icons imported here are shipped and the
// app makes no requests to other origins. An icon is decoration: it is hidden from assistive technology and adds no
// text, so a button keeps its label (and its accessible name) as before. To use another icon, import it here (play,
// pause and stop use the filled variant, which reads better at small sizes).
import addSvg from '@material-symbols/svg-400/rounded/add.svg';
import addBoxSvg from '@material-symbols/svg-400/rounded/add_box.svg';
import arrowBackSvg from '@material-symbols/svg-400/rounded/arrow_back.svg';
import arrowDownwardSvg from '@material-symbols/svg-400/rounded/arrow_downward.svg';
import arrowUpwardSvg from '@material-symbols/svg-400/rounded/arrow_upward.svg';
import buildSvg from '@material-symbols/svg-400/rounded/build.svg';
import callSplitSvg from '@material-symbols/svg-400/rounded/call_split.svg';
import cancelSvg from '@material-symbols/svg-400/rounded/cancel.svg';
import checkSvg from '@material-symbols/svg-400/rounded/check.svg';
import checkCircleSvg from '@material-symbols/svg-400/rounded/check_circle.svg';
import chevronLeftSvg from '@material-symbols/svg-400/rounded/chevron_left.svg';
import chevronRightSvg from '@material-symbols/svg-400/rounded/chevron_right.svg';
import closeSvg from '@material-symbols/svg-400/rounded/close.svg';
import codeSvg from '@material-symbols/svg-400/rounded/code.svg';
import contentCopySvg from '@material-symbols/svg-400/rounded/content_copy.svg';
import contentPasteSvg from '@material-symbols/svg-400/rounded/content_paste.svg';
import contrastSvg from '@material-symbols/svg-400/rounded/contrast.svg';
import createNewFolderSvg from '@material-symbols/svg-400/rounded/create_new_folder.svg';
import dataObjectSvg from '@material-symbols/svg-400/rounded/data_object.svg';
import databaseSvg from '@material-symbols/svg-400/rounded/database.svg';
import deleteSvg from '@material-symbols/svg-400/rounded/delete.svg';
import deleteSweepSvg from '@material-symbols/svg-400/rounded/delete_sweep.svg';
import descriptionSvg from '@material-symbols/svg-400/rounded/description.svg';
import downloadSvg from '@material-symbols/svg-400/rounded/download.svg';
import editSvg from '@material-symbols/svg-400/rounded/edit.svg';
import experimentSvg from '@material-symbols/svg-400/rounded/experiment.svg';
import extensionSvg from '@material-symbols/svg-400/rounded/extension.svg';
import factCheckSvg from '@material-symbols/svg-400/rounded/fact_check.svg';
import firstPageSvg from '@material-symbols/svg-400/rounded/first_page.svg';
import folderSvg from '@material-symbols/svg-400/rounded/folder.svg';
import folderOpenSvg from '@material-symbols/svg-400/rounded/folder_open.svg';
import formatColorResetSvg from '@material-symbols/svg-400/rounded/format_color_reset.svg';
import formatIndentIncreaseSvg from '@material-symbols/svg-400/rounded/format_indent_increase.svg';
import formatLineSpacingSvg from '@material-symbols/svg-400/rounded/format_line_spacing.svg';
import formatListNumberedSvg from '@material-symbols/svg-400/rounded/format_list_numbered.svg';
import formatSizeSvg from '@material-symbols/svg-400/rounded/format_size.svg';
import gridOnSvg from '@material-symbols/svg-400/rounded/grid_on.svg';
import historySvg from '@material-symbols/svg-400/rounded/history.svg';
import inkEraserSvg from '@material-symbols/svg-400/rounded/ink_eraser.svg';
import inputSvg from '@material-symbols/svg-400/rounded/input.svg';
import keyboardArrowDownSvg from '@material-symbols/svg-400/rounded/keyboard_arrow_down.svg';
import keyboardArrowUpSvg from '@material-symbols/svg-400/rounded/keyboard_arrow_up.svg';
import keyboardDoubleArrowLeftSvg from '@material-symbols/svg-400/rounded/keyboard_double_arrow_left.svg';
import keyboardDoubleArrowRightSvg from '@material-symbols/svg-400/rounded/keyboard_double_arrow_right.svg';
import keyboardReturnSvg from '@material-symbols/svg-400/rounded/keyboard_return.svg';
import lastPageSvg from '@material-symbols/svg-400/rounded/last_page.svg';
import libraryAddSvg from '@material-symbols/svg-400/rounded/library_add.svg';
import noteAddSvg from '@material-symbols/svg-400/rounded/note_add.svg';
import pauseSvg from '@material-symbols/svg-400/rounded/pause-fill.svg';
import playArrowSvg from '@material-symbols/svg-400/rounded/play_arrow-fill.svg';
import playCircleSvg from '@material-symbols/svg-400/rounded/play_circle.svg';
import publishedWithChangesSvg from '@material-symbols/svg-400/rounded/published_with_changes.svg';
import restartAltSvg from '@material-symbols/svg-400/rounded/restart_alt.svg';
import saveSvg from '@material-symbols/svg-400/rounded/save.svg';
import scienceSvg from '@material-symbols/svg-400/rounded/science.svg';
import settingsSvg from '@material-symbols/svg-400/rounded/settings.svg';
import settingsBackupRestoreSvg from '@material-symbols/svg-400/rounded/settings_backup_restore.svg';
import stepOverSvg from '@material-symbols/svg-400/rounded/step_over.svg';
import stopSvg from '@material-symbols/svg-400/rounded/stop-fill.svg';
import tableRowsSvg from '@material-symbols/svg-400/rounded/table_rows.svg';
import titleSvg from '@material-symbols/svg-400/rounded/title.svg';
import uploadSvg from '@material-symbols/svg-400/rounded/upload.svg';
import verticalAlignBottomSvg from '@material-symbols/svg-400/rounded/vertical_align_bottom.svg';
import visibilitySvg from '@material-symbols/svg-400/rounded/visibility.svg';
import visibilityOffSvg from '@material-symbols/svg-400/rounded/visibility_off.svg';
import wandStarsSvg from '@material-symbols/svg-400/rounded/wand_stars.svg';

const SOURCES = {
  add: addSvg, add_box: addBoxSvg, arrow_back: arrowBackSvg, arrow_downward: arrowDownwardSvg,
  arrow_upward: arrowUpwardSvg, build: buildSvg, call_split: callSplitSvg, cancel: cancelSvg, check: checkSvg,
  check_circle: checkCircleSvg, chevron_left: chevronLeftSvg, chevron_right: chevronRightSvg, close: closeSvg,
  code: codeSvg, content_copy: contentCopySvg, content_paste: contentPasteSvg, contrast: contrastSvg,
  create_new_folder: createNewFolderSvg, data_object: dataObjectSvg, database: databaseSvg, delete: deleteSvg,
  delete_sweep: deleteSweepSvg, description: descriptionSvg, download: downloadSvg, edit: editSvg,
  experiment: experimentSvg, extension: extensionSvg, fact_check: factCheckSvg, first_page: firstPageSvg,
  folder: folderSvg, folder_open: folderOpenSvg, format_color_reset: formatColorResetSvg,
  format_indent_increase: formatIndentIncreaseSvg, format_line_spacing: formatLineSpacingSvg,
  format_list_numbered: formatListNumberedSvg, format_size: formatSizeSvg, grid_on: gridOnSvg, history: historySvg,
  ink_eraser: inkEraserSvg, input: inputSvg, keyboard_arrow_down: keyboardArrowDownSvg,
  keyboard_arrow_up: keyboardArrowUpSvg, keyboard_double_arrow_left: keyboardDoubleArrowLeftSvg,
  keyboard_double_arrow_right: keyboardDoubleArrowRightSvg, keyboard_return: keyboardReturnSvg,
  last_page: lastPageSvg, library_add: libraryAddSvg, note_add: noteAddSvg, pause: pauseSvg, play_arrow: playArrowSvg,
  play_circle: playCircleSvg, published_with_changes: publishedWithChangesSvg, restart_alt: restartAltSvg,
  save: saveSvg, science: scienceSvg, settings: settingsSvg, settings_backup_restore: settingsBackupRestoreSvg,
  step_over: stepOverSvg, stop: stopSvg, table_rows: tableRowsSvg, title: titleSvg, upload: uploadSvg,
  vertical_align_bottom: verticalAlignBottomSvg, visibility: visibilitySvg, visibility_off: visibilityOffSvg,
  wand_stars: wandStarsSvg,
} as const;

/** The name of an icon, as in Material Symbols. */
export type IconName = keyof typeof SOURCES;

/** The drawing inside a Material Symbols SVG, without its <svg> element (which carries a fixed size of its own). */
const drawings = new Map<IconName, string>();
const drawing = (name: IconName) => {
  let inner = drawings.get(name);
  if (inner === undefined) drawings.set(name, inner = SOURCES[name].replace(/^\s*<svg[^>]*>|<\/svg>\s*$/g, ''));
  return inner;
};

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={className ? `icon ${className}` : 'icon'} width={size} height={size} viewBox="0 -960 960 960" fill="currentColor"
      aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: drawing(name) }} />
  );
}
