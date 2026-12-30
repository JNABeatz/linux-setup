import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

function getAppLabel(statusIcon, key) {
    const ind = statusIcon._indicator;
    const candidates = [
        ind?.title,
        ind?.accessibleName,
        statusIcon.accessible_name,
        ind?.id,
        key.replace(/^appindicator-/, ''),
    ];
    for (const c of candidates) {
        const s = typeof c === 'string' ? c.trim() : '';
        if (s && s !== 'status-notifier-icon')
            return s;
    }
    return 'Aplicación';
}

function makeAppIconWidget(statusIcon) {
    const src = statusIcon.icon;
    if (src?.gicon) {
        return new St.Icon({
            gicon: src.gicon,
            icon_size: 18,
            style_class: 'popup-menu-icon',
        });
    }
    const iconName = src?.icon_name || 'application-x-executable-symbolic';
    return new St.Icon({
        icon_name: iconName,
        icon_size: 18,
        style_class: 'popup-menu-icon',
    });
}

const TrayDrawerButton = GObject.registerClass(
class TrayDrawerButton extends PanelMenu.Button {
    _init() {
        super._init(0.5, 'Tray Drawer', false);

        this._box = new St.BoxLayout({
            style_class: 'tray-drawer-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._icon = new St.Icon({
            icon_name: 'pan-down-symbolic',
            style_class: 'system-status-icon tray-drawer-icon',
            icon_size: 16,
        });
        this._countLabel = new St.Label({
            text: '',
            style_class: 'tray-drawer-count',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._box.add_child(this._icon);
        this._box.add_child(this._countLabel);
        this.add_child(this._box);
        this.accessible_name = 'Aplicaciones en segundo plano';
    }

    updateState(isOpen, count) {
        this._icon.icon_name = isOpen ? 'pan-up-symbolic' : 'pan-down-symbolic';
        this._countLabel.text = count > 0 ? String(count) : '';
        this._countLabel.visible = count > 0;
        if (isOpen)
            this._box.add_style_class_name('tray-drawer-open');
        else
            this._box.remove_style_class_name('tray-drawer-open');
        this.visible = count > 0;
    }
});

export default class TrayDrawerExtension extends Extension {
    enable() {
        this._reordering = false;
        this._hiddenContainers = new Set();
        this._watchedIcons = new Map();
        this._delayIds = new Map();
        this._openAfterCloseId = 0;
        this._activeAppMenu = null;
        this._activeAppMenuSignalId = 0;

        this._button = new TrayDrawerButton();
        Main.panel.addToStatusArea(this.uuid, this._button, -1, 'right');

        this._menuOpenId = this._button.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._rebuildMenu();
            this._button.updateState(isOpen, this._getActiveEntries().length);
        });

        this._rightBox = Main.panel._rightBox;
        this._addedId = this._rightBox.connect('child-added', () => this._sync());
        this._removedId = this._rightBox.connect('child-removed', () => this._sync());

        this._sync();
    }

    _getTrayEntries() {
        const entries = [];
        for (const [key, icon] of Object.entries(Main.panel.statusArea)) {
            if (!key.startsWith('appindicator-') || !icon || !icon.container)
                continue;
            entries.push({key, icon});
        }
        return entries;
    }

    _getActiveEntries() {
        return this._getTrayEntries().filter(({icon}) => icon.visible);
    }

    _watchIcon(icon) {
        if (this._watchedIcons.has(icon))
            return;
        const visId = icon.connect('notify::visible', () => this._sync());
        const desId = icon.connect('destroy', () => {
            this._watchedIcons.delete(icon);
            this._hiddenContainers.delete(icon.container);
            const delayId = this._delayIds.get(icon);
            if (delayId) {
                GLib.Source.remove(delayId);
                this._delayIds.delete(icon);
            }
            if (this._activeAppMenu === icon.menu)
                this._clearActiveAppMenu();
            this._sync();
        });
        this._watchedIcons.set(icon, {visId, desId});
    }

    _clearActiveAppMenu() {
        if (this._activeAppMenu && this._activeAppMenuSignalId) {
            try {
                this._activeAppMenu.disconnect(this._activeAppMenuSignalId);
            } catch {
                // Already destroyed.
            }
        }
        this._activeAppMenu = null;
        this._activeAppMenuSignalId = 0;
    }

    _hideContainer(icon) {
        const c = icon.container;
        if (!c || this._activeAppMenu === icon.menu)
            return;
        // Let appIndicator load its icon while mapped before hiding its container.
        const hasIcon = Boolean(icon.icon?.gicon || icon.icon?.icon_name);
        if (!hasIcon && !this._delayIds.has(icon)) {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                this._delayIds.delete(icon);
                if (icon.container && icon.visible && this._activeAppMenu !== icon.menu) {
                    icon.container.hide();
                    this._hiddenContainers.add(icon.container);
                }
                if (this._button && !this._button.menu.isOpen)
                    this._rebuildMenu();
                return GLib.SOURCE_REMOVE;
            });
            this._delayIds.set(icon, id);
            return;
        }
        if (c.visible) {
            c.hide();
            this._hiddenContainers.add(c);
        }
    }

    _placeDrawer() {
        if (this._reordering || !this._rightBox || !this._button)
            return;
        const drawerContainer = this._button.container;
        if (!drawerContainer || drawerContainer.get_parent() !== this._rightBox)
            return;

        this._reordering = true;
        try {
            const kids = this._rightBox.get_children();
            const dIdx = kids.indexOf(drawerContainer);
            const qsContainer = Main.panel.statusArea.quickSettings?.container;
            const qsIdx = qsContainer && qsContainer.get_parent() === this._rightBox
                ? kids.indexOf(qsContainer)
                : -1;

            if (qsIdx !== -1) {
                if (dIdx !== -1 && dIdx !== qsIdx - 1)
                    this._rightBox.set_child_below_sibling(drawerContainer, qsContainer);
            } else if (dIdx !== -1 && dIdx !== kids.length - 1) {
                this._rightBox.set_child_at_index(drawerContainer, kids.length - 1);
            }
        } finally {
            this._reordering = false;
        }
    }

    _sync() {
        if (!this._button || this._reordering)
            return;

        const entries = this._getTrayEntries();
        let activeCount = 0;

        for (const {icon} of entries) {
            this._watchIcon(icon);
            if (icon.visible) {
                activeCount++;
                this._hideContainer(icon);
            }
        }

        this._placeDrawer();
        this._button.updateState(this._button.menu.isOpen, activeCount);
        // Keep the menu populated so GNOME Shell's PopupMenu.open() never skips opening.
        if (!this._button.menu.isOpen)
            this._rebuildMenu();
    }

    _openAppMenu(icon) {
        this._button.menu.close();
        if (this._openAfterCloseId) {
            GLib.Source.remove(this._openAfterCloseId);
            this._openAfterCloseId = 0;
        }
        this._openAfterCloseId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 90, () => {
            this._openAfterCloseId = 0;
            if (!icon.container || !icon.visible)
                return GLib.SOURCE_REMOVE;

            if (icon.menu && icon.menu.numMenuItems > 0) {
                this._clearActiveAppMenu();
                this._placeNextToDrawer(icon.container);
                icon.container.show();
                this._hiddenContainers.delete(icon.container);

                this._activeAppMenu = icon.menu;
                this._activeAppMenuSignalId = icon.menu.connect('open-state-changed', (_m, isOpen) => {
                    if (!isOpen) {
                        this._clearActiveAppMenu();
                        if (icon.container && icon.visible) {
                            icon.container.hide();
                            this._hiddenContainers.add(icon.container);
                        }
                    }
                });
                icon.menu.open(true);
            } else {
                this._activateApp(icon);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _activateApp(icon) {
        try {
            icon._indicator?.open?.(0, 0, global.get_current_time());
        } catch (err) {
            logError(err, 'TrayDrawer: failed to activate app');
        }
    }

    _placeNextToDrawer(container) {
        if (!this._rightBox || container.get_parent() !== this._rightBox)
            return;
        this._reordering = true;
        try {
            if (this._button?.container?.get_parent() === this._rightBox)
                this._rightBox.set_child_below_sibling(container, this._button.container);
            else
                this._rightBox.set_child_at_index(container, 0);
        } finally {
            this._reordering = false;
        }
    }

    _rebuildMenu() {
        const menu = this._button.menu;
        menu.removeAll();

        const titleItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        titleItem.add_child(new St.Label({
            text: 'SEGUNDO PLANO',
            style_class: 'tray-drawer-section-title',
        }));
        menu.addMenuItem(titleItem);

        const active = this._getActiveEntries();
        if (active.length === 0) {
            const empty = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
            empty.add_child(new St.Label({
                text: 'No hay aplicaciones en segundo plano',
                style_class: 'tray-drawer-empty',
            }));
            menu.addMenuItem(empty);
            return;
        }

        for (const {key, icon} of active) {
            const item = new PopupMenu.PopupBaseMenuItem();
            const row = new St.BoxLayout({
                style_class: 'tray-drawer-row',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            row.add_child(makeAppIconWidget(icon));
            row.add_child(new St.Label({
                text: getAppLabel(icon, key),
                style_class: 'tray-drawer-app-name',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));

            if (icon._indicator?.supportsActivation !== false && icon.menu?.numMenuItems > 0) {
                const openBtn = new St.Button({
                    label: 'Abrir',
                    style_class: 'tray-drawer-open-btn',
                    can_focus: true,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                openBtn.connect('clicked', () => {
                    this._button.menu.close();
                    this._activateApp(icon);
                    return Clutter.EVENT_STOP;
                });
                row.add_child(openBtn);
            }

            item.add_child(row);
            item.connect('activate', () => this._openAppMenu(icon));
            menu.addMenuItem(item);
        }
    }

    disable() {
        if (this._openAfterCloseId) {
            GLib.Source.remove(this._openAfterCloseId);
            this._openAfterCloseId = 0;
        }
        for (const id of this._delayIds.values())
            GLib.Source.remove(id);
        this._delayIds.clear();

        this._clearActiveAppMenu();

        if (this._addedId) {
            this._rightBox.disconnect(this._addedId);
            this._addedId = 0;
        }
        if (this._removedId) {
            this._rightBox.disconnect(this._removedId);
            this._removedId = 0;
        }
        if (this._menuOpenId && this._button) {
            this._button.menu.disconnect(this._menuOpenId);
            this._menuOpenId = 0;
        }

        for (const [icon, ids] of this._watchedIcons) {
            try {
                icon.disconnect(ids.visId);
                icon.disconnect(ids.desId);
            } catch {
                // Already destroyed.
            }
        }
        this._watchedIcons.clear();

        for (const container of this._hiddenContainers) {
            try {
                container.show();
            } catch {
                // Already destroyed.
            }
        }
        this._hiddenContainers.clear();

        this._button?.destroy();
        this._button = null;
        this._rightBox = null;
    }
}
