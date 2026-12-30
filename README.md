# Todoist for Orca

Manage Todoist tasks in the right sidebar of Orca.
Type dates and priorities in Quick Add. Drag tasks into order.
Use keyboard shortcuts to complete tasks or change their due dates.

![Today and Quick Add in the Todoist sidebar](https://raw.githubusercontent.com/gasparhabif/todoist-for-orca/main/images/quick-add.png)

This independent community plugin uses the Todoist API. It follows the Orca theme.
Each user needs a Todoist account and a personal API token.

## Installation

Use Orca 1.4.318 or later on macOS.
Find **Todoist for Orca** by **gasparhabif** in the Orca plugin directory.
Select **Install**.

You can also install the plugin from GitHub with the Orca CLI.

```sh
orca plugin install https://github.com/gasparhabif/todoist-for-orca --json
```

Review the publisher and the permissions before you approve the installation.
If you use the CLI, Orca gives you a command to approve the installation.
Run that command only if you trust the plugin.

The worker runs with your Mac account permissions.
It requests only `secrets:own` from Orca.
It sends API requests to https://api.todoist.com/api/v1/ and refuses redirects.
It does not use workspace files or terminal data.

To update an existing installation, run this command.

```sh
orca plugin update gasparhabif.todoist-app --json
```

## Connect

Open **Todoist** in the right sidebar or click **Todoist** in the status bar.

1. Open Todoist settings at https://app.todoist.com/app/settings/integrations.
2. Select **Developer**.
3. Click **Copy API token**.
4. Paste the token into **API token** in the Orca sidebar.
5. Click **Connect**.

Keep the token out of messages, source files, and terminal commands.
The plugin checks the token with a read request.
Orca stores it in the encrypted store for this plugin.
The plugin refuses to save it without an operating system keychain.

## Use the sidebar

- Open the menu to select Today, Inbox, Upcoming, All tasks, Completed, a project, or a label.
- Press **C** or **Q** for Quick Add. The top **+** and the **Add task** button below the list also open Quick Add.
- Press **A** to add a task with the full editor.
- Press **/** to search. Press **Enter** to run a Todoist filter.
- Press **M** for the menu. Press **Esc** to return to the list.
- Select a task name to edit its details, move it, add a sub-task, or comment.
- Click the circle to complete a task. Use **Undo** to reopen a task that does not repeat.
- Use **View options** for the list, board, calendar, and sort order.
- Select **Disconnect Todoist** in **View options** to remove the saved token.

The panel reads changes every minute while the list is open.
Use **Sync now** to refresh immediately.

## Move overdue tasks to today

![The sidebar before and after moving three overdue tasks to today](https://raw.githubusercontent.com/gasparhabif/todoist-for-orca/main/images/move-to-today.png)

1. Open **Today** or **Upcoming** in the list or board view.
2. Select **Move to today** beside **Overdue**.
3. Check the number of tasks.
4. Select **Move to today** to confirm.

The sidebar includes tasks in the collapsed group. It checks Todoist again before it changes any dates.
It skips tasks that are no longer overdue. Tasks keep their due times, repeat schedules, priorities, and deadlines.
If Todoist rejects a change, the task stays in **Overdue**.

## Create a task

Type a name such as `Call Sam tomorrow at 9am P1` or `Send proofs 2027-01-14 P2`.
The sidebar previews common English dates, times, and priorities as you type.
Quick Add sends the text to Todoist when you submit it. Todoist applies its own language settings.
Select **Details** to check or change the date, priority, project, or section before you save.
The sidebar opens the full form for projects with duplicate names so it can use the correct project ID.

Press **Enter** to add the task.
In Today and Upcoming, a task without a date gets today's date. In the calendar, it gets the selected date.
Quick Add applies this default with a separate update after Todoist confirms that the task has no date.
The sidebar shows the saved task and moves focus to it.
When a future date excludes the task from Today, the sidebar opens Upcoming.
If a filter hides the task, the sidebar opens its project.

## Keyboard shortcuts

Click an empty area in the Todoist sidebar to give it keyboard focus.
The bar at the bottom shows shortcuts for the current view.
Press **?** or select **All keys** to see the full guide.

| Key | Action |
| --- | --- |
| **↑** or **↓** | Focus a task. **K** and **J** also work. |
| **←** or **→** | Move to a different board column. |
| **C** or **Q** | Open Quick Add. Press **Enter** to create the task. |
| **Enter** | Open the task. |
| **E** | Complete the task. |
| **Command + Z** | Undo completion while **Undo** is visible. |
| **S** | Move the due date to tomorrow. Keep the current time and repeat schedule. |
| **T** | Open the date and time picker. |
| **1** to **4** | Set the priority. **1** is the highest priority. |
| **Y** | Open the priority menu. |
| **Esc** | Close a menu or cancel a selection. |

After **T**, press **H** for one hour from now or **W** for one week from today.
For a custom date, press **D**. Press **T** again to edit the time.
Press **Enter** to save. Snoozing changes the due date in Todoist. It keeps the deadline.

The sidebar uses the Todoist shortcuts for navigation, completion, priority, and date selection.
See https://www.todoist.com/help/todoist/features/use-keyboard-shortcuts-in-todoist-Wyovn2 for the Todoist shortcuts.
The sidebar adds **S** for tomorrow.

## Task order

The sidebar starts with **Priority**. Each day, section, or project shows P1 first and P4 last.
New tasks go to the end of their priority, regardless of the due time.
Drag a task above or below another task with the same priority.
You can also focus a task and press **Option + Up** or **Option + Down**.
These actions keep the priority unchanged. Use **1** to **4** to change it.

The sidebar uses your private Todoist order for tasks with the same priority.
This order applies across views, including Today and Upcoming.
To reorder across priorities, select **Manual** under **View options** → **Sort by**.

## Drag and drop

- Drag a task by its name or the handle next to it. The blue line shows the new position.
- Drag a task to another section in a project. Use **No section** to remove it from a section.
- Hold a task over the top bar to see the project list. Drop it on a project.
- In the **All tasks** board, drop a task in a different project column.
- In **Upcoming**, drop a task on a day or a calendar date to change the due date.
- Drag a section by its heading. In the menu, drag personal projects that have the same parent.
- Hold a task near an edge to scroll. Press **Esc** to cancel a drag.
- For keyboard control, focus a task name, section heading, or project name. Press **Option + Up** or **Option + Down**.

A drop saves the change to Todoist.
The order in **Today** and **Upcoming** is private.
In **Manual**, changes to a shared project's order can affect other people.
You can reorder sub-tasks under the same parent. Use task details to move a sub-task to another project.
Use **Priority** to reorder search results within a priority. Use the top bar to move a result to another project.

## Project colors

The panel shows each project's Todoist color on the project icon.
Select **…** beside a project in the menu. You can also select the colored icon beside the project title.
Select one of the 20 colors. Select **Save** to change the project in Todoist.
Select **Cancel** to keep the current color.
You can also select a color when you create a project.

## Scope

This panel has its own interface. Orca does not let sidebar plugins embed the Todoist website.
Completed shows the last seven days. The board groups tasks and supports horizontal scrolling.
The panel does not support file uploads or offline changes.
The separate **Quick Add in Todoist for Mac** command requires the desktop app.
The API token gives access to your account. Actions such as completing a task change your account.

## License

The MIT license covers Todoist for Orca, including version 0.5.0.
You can use, change, and distribute the plugin.
Keep the copyright and permission notices with copies or substantial portions of the software.
See https://github.com/gasparhabif/todoist-for-orca/blob/main/LICENSE for the full terms.
The included fractional-indexing library keeps its CC0 license.

## Development

Run these commands in a local checkout.

```sh
npm ci
npm run check
npm test
npm run test:panel
```

The panel tests use Chrome and Node.js 22.6 or later.
The tests simulate network requests. They do not need a token.
Use a clean checkout without `node_modules` for local plugin installation.
Orca rejects symbolic links in plugin folders.
The installed plugin needs no npm install.
The worker uses fractional-indexing 3.2.0 from https://github.com/rocicorp/fractional-indexing to calculate Todoist positions.
The source and the CC0 license are in `src/vendor/fractional-indexing`.

- Todoist API documentation at https://developer.todoist.com/api/v1/
- Token instructions at https://www.todoist.com/help/todoist/integrations/find-your-api-token-Jpzx9IIlB
