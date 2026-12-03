# In-Note Gantt Chart

Draw and edit Gantt charts inside your notes, and see every chart on one shared timeline with filters by note and section.

A Gantt chart is a schedule drawn as horizontal bars on a calendar, one row per activity. This plugin draws one inside any note. The chart is saved in the note itself as a plain text block, so it moves, syncs and backs up with the note.

![A chart inside a note](images/chart-in-note.png)

## Add a chart to a note

1. Open a note and place the cursor where the chart should go.
2. Run the command **Insert Gantt chart** from the command palette.
3. Switch to reading view or live preview. An empty two-week chart appears.
4. Select **+ Row**, type a row name, and start drawing bars.
5. To group rows under a named heading, such as "Planning" or "Work", select **+ Section** and type the heading. Rows added after it belong to it.

## Edit a chart

- **Draw a bar:** drag across a row, double-click a day, or select the **+** next to the row name.
- **Move or stretch a bar:** drag the bar, or drag either end. Bars snap to half days.
- **Rename or delete a bar:** double-click it to rename it, or right-click it for a menu.
- **Type a bar's dates:** right-click the bar and choose **Set dates…**. Type the start and end as MM/DD/YYYY and pick the half of the day for each. If the dates fall outside the chart, the chart's dates widen to show the bar.
- **Row color:** select the small square next to the row name and pick any color in the color picker. Right-click the row and choose "Use default color" to go back to the theme color.
- **Calendar view:** select **Calendar** at the top right of a chart to see two months side by side, with each bar as a colored strip. **Gantt** switches back. The arrows step one month. Bars are changed in the Gantt view, or by right-clicking a strip and choosing **Set dates…**.
- **Reorder rows:** drag the dotted handle at the left of a row up or down. A row moves within its own section.
- **Move, delete or group rows:** right-click a row name to move it up or down, delete it, or add a section heading above it.
- **Dates shown:** select the date button above the chart and pick one, two or four weeks, or custom dates.
- **Name column width:** drag the border between the names and the dates.
- **Scroll:** use the scroll bar under the dates. The arrows at its two ends move one day at a time.
- **Undo:** click the chart, then press Ctrl+Z (Cmd+Z on Mac).

Weekends are shaded and a line marks today.

![The same chart in the calendar view](images/calendar.png)

## See all charts together

Select the calendar icon in the left ribbon, or run **Open combined Gantt chart**. A tab opens with every chart in the vault on one timeline, grouped by note and then by section.

![All charts on one timeline](images/combined-tab.png)

- The timeline fills the width of the tab. The date button sets where it starts, and the scroll bar and its arrows move it a day at a time.
- **Calendar** shows as many months side by side as fit the tab. The arrows step one month at a time.
- Bars can be dragged here too. Each change is written back to the note it came from.
- Rows, colors, sections and the chart's own dates are edited in the note.
- Select a note's heading to open that note. Select the arrow beside it to fold its rows away.

### Filter what the combined chart shows

Select **Filter** to choose which notes, sections and activities to show. The search box narrows the list, and **Show all** and **Hide all** apply to what the search shows. Your choices are remembered.

To keep a filter for later, select **Save current filter as…** and give it a name. Saved filters appear as buttons beside the Filter button. Right-click one to rename or delete it.

![The filter drop-down](images/combined-filter.png)

![The combined chart as a calendar](images/combined-calendar.png)

## The text format

You can also write or edit a chart by hand. Each line is one item:

````
```gantt
range: 2026-12-01 to 2026-12-14
section: Planning
row: Design | #4a9eff
- Sketch | 2026-12-01 to 2026-12-03
- Review | 2026-12-04
row: Permits
- Apply | 2026-12-02 pm to 2026-12-09 am
```
````

- `range:` is the first and last day shown.
- `view: calendar` opens the chart in the calendar view. Without it, the chart opens as a Gantt chart.
- `section:` is a heading over the rows below it.
- `row:` is a row name, with an optional color.
- `- name | dates` is a bar on the row above it. A single date is the whole day. `pm` on a start date means the bar starts at noon, and `am` on an end date means it ends at noon.
- Lines the plugin does not recognize are kept exactly as written.

## Notes

- **Desktop only.** The plugin has not been tried on phones or tablets, and dragging bars by touch has not been built.
- **No network use.** The plugin makes no internet connections and collects no data. It reads the notes in your vault to build the combined chart and changes only the `gantt` blocks you edit.
- The chart opens no earlier than two days before today.

## Install by hand

Until the plugin is in Obsidian's community list, you can install it yourself:

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release on this page.
2. Put them in a folder named `in-note-gantt` inside your vault's `.obsidian/plugins` folder.
3. In Obsidian, open **Settings → Community plugins** and switch on **In-Note Gantt Chart**.

## Build from source

```
npm install
npm run build   # makes main.js
npm test        # automated checks, run in a headless Microsoft Edge
npm run lint    # Obsidian's own code checks
```

## License

MIT. See [LICENSE](LICENSE).
