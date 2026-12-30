import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

const SCENES = {
    1: 'Ocean',
    2: 'Romance',
    3: 'Sunset',
    4: 'Party',
    5: 'Fireplace',
    6: 'Cozy',
    7: 'Forest',
    8: 'Pastel colors',
    9: 'Wake-up',
    10: 'Bedtime',
    11: 'Warm white',
    12: 'Daylight',
    13: 'Cool white',
    14: 'Night light',
    15: 'Focus',
    16: 'Relax',
    17: 'True colors',
    18: 'TV time',
    19: 'Plantgrowth',
    20: 'Spring',
    21: 'Summer',
    22: 'Fall',
    23: 'Deep dive',
    24: 'Jungle',
    25: 'Mojito',
    26: 'Club',
    27: 'Christmas',
    28: 'Halloween',
    29: 'Candlelight',
    30: 'Golden white',
    31: 'Pulse',
    32: 'Steampunk',
    33: 'Diwali',
    34: 'White',
    35: 'Alarm',
    36: 'Snowy sky',
    40: 'Dim-to-warm',
    1000: 'Rhythm',
};

const DEFAULT_QUICK_SCENES = [11, 6, 5, 3, 1];

const COLOR_SWATCHES = [
    ['rojo', '#e53935'],
    ['naranja', '#fb8c00'],
    ['amarillo', '#fdd835'],
    ['verde', '#43a047'],
    ['cian', '#00acc1'],
    ['azul', '#1e88e5'],
    ['morado', '#8e24aa'],
    ['rosa', '#ec407a'],
    ['blanco', '#eceff1'],
];

function findWizBinary() {
    const local = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'wiz']);
    if (GLib.file_test(local, GLib.FileTest.IS_EXECUTABLE))
        return local;
    return GLib.find_program_in_path('wiz') ?? local;
}

function readWizConfig() {
    const cfgPath = GLib.build_filenamev([GLib.get_home_dir(), '.config', 'wiz-cli', 'config.json']);
    try {
        const [ok, bytes] = GLib.file_get_contents(cfgPath);
        if (!ok || !bytes)
            return {};
        const text = new TextDecoder().decode(bytes);
        return JSON.parse(text);
    } catch {
        return {};
    }
}

const WizIndicator = GObject.registerClass(
class WizIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'WiZ Control');

        this._extension = extension;
        this._wizBin = findWizBinary();
        this._cancellable = new Gio.Cancellable();
        this._syncing = false;
        this._dimDebounceId = 0;
        this._pollId = 0;
        this._state = {state: false, dimming: 100};

        // Top-bar icon + percentage label
        const box = new St.BoxLayout({
            style_class: 'wiz-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const iconFile = Gio.File.new_for_path(`${extension.path}/icons/wiz-bulb-symbolic.svg`);
        this._panelIcon = new St.Icon({
            gicon: new Gio.FileIcon({file: iconFile}),
            style_class: 'system-status-icon wiz-panel-icon-off',
            icon_size: 16,
        });
        this._panelLabel = new St.Label({
            text: 'WiZ',
            style_class: 'wiz-panel-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this._panelIcon);
        box.add_child(this._panelLabel);
        this.add_child(box);

        this._buildMenu();

        this._pressId = this.connect('button-press-event', (_actor, event) => {
            if (event.get_button() === Clutter.BUTTON_MIDDLE) {
                this._runWiz(['toggle'], () => this._refreshStatus());
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._openId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen) {
                this._rebuildFavorites();
                this._refreshStatus();
            }
        });

        this._refreshStatus();
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
            this._refreshStatus();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _buildMenu() {
        // Power switch
        this._powerSwitch = new PopupMenu.PopupSwitchMenuItem('Luz WiZ', false);
        this._powerChangedId = this._powerSwitch.connect('toggled', (_item, state) => {
            if (this._syncing)
                return;
            this._runWiz([state ? 'on' : 'off'], () => this._refreshStatus());
        });
        this.menu.addMenuItem(this._powerSwitch);

        // Live status subtitle
        const subItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        this._subtitleLabel = new St.Label({
            text: 'Consultando bombilla...',
            style_class: 'wiz-subtitle',
        });
        subItem.add_child(this._subtitleLabel);
        this.menu.addMenuItem(subItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // Brightness slider row
        this._addSectionTitle('BRILLO');
        const sliderItem = new PopupMenu.PopupBaseMenuItem({activate: false});
        const sliderRow = new St.BoxLayout({
            style_class: 'wiz-slider-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const dimIcon = new St.Icon({
            icon_name: 'display-brightness-symbolic',
            style_class: 'popup-menu-icon',
            icon_size: 16,
        });
        this._dimSlider = new Slider(1);
        this._dimSlider.x_expand = true;
        this._dimValueLabel = new St.Label({
            text: '100%',
            style_class: 'wiz-slider-pct',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dimChangedId = this._dimSlider.connect('notify::value', () => {
            const pct = Math.max(10, Math.min(100, Math.round(10 + this._dimSlider.value * 90)));
            this._dimValueLabel.text = `${pct}%`;
            if (this._syncing)
                return;
            if (this._dimDebounceId)
                GLib.Source.remove(this._dimDebounceId);
            this._dimDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
                this._dimDebounceId = 0;
                this._runWiz(['dim', String(pct)], () => this._refreshStatus());
                return GLib.SOURCE_REMOVE;
            });
        });
        sliderRow.add_child(dimIcon);
        sliderRow.add_child(this._dimSlider);
        sliderRow.add_child(this._dimValueLabel);
        sliderItem.add_child(sliderRow);
        this.menu.addMenuItem(sliderItem);

        // White temperature row
        this._addSectionTitle('TEMPERATURA');
        const tempItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const tempRow = new St.BoxLayout({style_class: 'wiz-btn-row'});
        for (const [label, arg] of [['Cálido', '2700'], ['Neutro', '4000'], ['Día', '5500'], ['Frío', '6000']]) {
            tempRow.add_child(this._makePillButton(label, () => {
                this._runWiz(['temp', arg], () => this._refreshStatus());
            }));
        }
        tempItem.add_child(tempRow);
        this.menu.addMenuItem(tempItem);

        // Color swatches row
        this._addSectionTitle('COLOR');
        const swatchItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const swatchRow = new St.BoxLayout({style_class: 'wiz-btn-row'});
        for (const [colorName, hex] of COLOR_SWATCHES) {
            const btn = new St.Button({
                style_class: 'wiz-swatch-btn',
                style: `background-color: ${hex};`,
                accessible_name: colorName,
                can_focus: true,
            });
            btn.connect('clicked', () => {
                this._runWiz(['color', colorName], () => this._refreshStatus());
            });
            swatchRow.add_child(btn);
        }
        swatchItem.add_child(swatchRow);
        this.menu.addMenuItem(swatchItem);

        // Favorite scenes section (populated dynamically from config.json)
        this._addSectionTitle('ESCENAS FAVORITAS (★)');
        const favItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        this._favRow = new St.BoxLayout({style_class: 'wiz-btn-row'});
        favItem.add_child(this._favRow);
        this.menu.addMenuItem(favItem);
        this._rebuildFavorites();

        // Submenu with all scenes
        const allScenesMenu = new PopupMenu.PopupSubMenuMenuItem('Todas las escenas');
        for (const [sid, name] of Object.entries(SCENES).sort((a, b) => Number(a[0]) - Number(b[0]))) {
            allScenesMenu.menu.addAction(name, () => {
                this._runWiz(['scene', sid], () => this._refreshStatus());
            });
        }
        this.menu.addMenuItem(allScenesMenu);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // Footer actions
        this.menu.addAction('Actualizar estado', () => this._refreshStatus());
        this.menu.addAction('Abrir interfaz completa (TUI)', () => this._openTui());
    }

    _addSectionTitle(text) {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        item.add_child(new St.Label({text, style_class: 'wiz-section-title'}));
        this.menu.addMenuItem(item);
    }

    _makePillButton(label, onClick) {
        const btn = new St.Button({
            label,
            style_class: 'wiz-pill-btn',
            can_focus: true,
        });
        btn.connect('clicked', onClick);
        return btn;
    }

    _rebuildFavorites() {
        this._favRow.destroy_all_children();
        const cfg = readWizConfig();
        const favs = Array.isArray(cfg.favorite_scenes) && cfg.favorite_scenes.length > 0
            ? cfg.favorite_scenes.slice(0, 5)
            : DEFAULT_QUICK_SCENES;

        for (const sid of favs) {
            const name = SCENES[sid] ?? `#${sid}`;
            this._favRow.add_child(this._makePillButton(`★ ${name}`, () => {
                this._runWiz(['scene', String(sid)], () => this._refreshStatus());
            }));
        }
    }

    _openTui() {
        const tuiBin = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'wiz-tui']);
        const terminal = GLib.find_program_in_path('kitty') ?? GLib.find_program_in_path('x-terminal-emulator');
        if (!terminal)
            return;
        try {
            const argv = terminal.endsWith('kitty')
                ? [terminal, '--title', 'WiZ Control', tuiBin]
                : [terminal, '-e', tuiBin];
            Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
        } catch (err) {
            logError(err, 'Failed to launch wiz-tui');
        }
    }

    _runWiz(args, onSuccess) {
        try {
            const proc = Gio.Subprocess.new(
                [this._wizBin, '--json', ...args],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            );
            proc.communicate_utf8_async(null, this._cancellable, (p, res) => {
                try {
                    const [, stdout, stderr] = p.communicate_utf8_finish(res);
                    if (!p.get_successful()) {
                        this._subtitleLabel.text = (stderr || 'Error al comunicar con WiZ').trim();
                        return;
                    }
                    if (onSuccess)
                        onSuccess(stdout);
                } catch (err) {
                    if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        this._subtitleLabel.text = 'Sin conexión con la bombilla';
                }
            });
        } catch (err) {
            logError(err, 'Failed to execute wiz CLI');
        }
    }

    _refreshStatus() {
        this._runWiz(['status'], stdout => {
            try {
                const data = JSON.parse(stdout);
                const pilot = data.pilot ?? {};
                this._applyPilot(data.ip ?? '', pilot);
            } catch {
                this._subtitleLabel.text = 'Respuesta inválida';
            }
        });
    }

    _applyPilot(ip, pilot) {
        this._state = pilot;
        const isOn = Boolean(pilot.state);
        const dim = Number.isFinite(pilot.dimming) ? Math.max(10, Math.min(100, pilot.dimming)) : 100;

        this._panelIcon.style_class = isOn
            ? 'system-status-icon wiz-panel-icon-on'
            : 'system-status-icon wiz-panel-icon-off';
        this._panelLabel.text = isOn ? `${dim}%` : 'OFF';

        const parts = [ip || 'WiZ'];
        if (pilot.temp)
            parts.push(`${pilot.temp} K`);
        if (pilot.r !== undefined && pilot.g !== undefined && pilot.b !== undefined)
            parts.push(`RGB(${pilot.r},${pilot.g},${pilot.b})`);
        if (pilot.sceneId)
            parts.push(SCENES[pilot.sceneId] ?? `#${pilot.sceneId}`);
        if (pilot.rssi !== undefined)
            parts.push(`${pilot.rssi} dBm`);
        this._subtitleLabel.text = parts.join(' · ');

        this._syncing = true;
        try {
            this._powerSwitch.setToggleState(isOn);
            this._dimSlider.value = (dim - 10) / 90;
            this._dimValueLabel.text = `${dim}%`;
        } finally {
            this._syncing = false;
        }
    }

    destroy() {
        if (this._dimDebounceId) {
            GLib.Source.remove(this._dimDebounceId);
            this._dimDebounceId = 0;
        }
        if (this._pollId) {
            GLib.Source.remove(this._pollId);
            this._pollId = 0;
        }
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._pressId) {
            this.disconnect(this._pressId);
            this._pressId = 0;
        }
        if (this._openId) {
            this.menu.disconnect(this._openId);
            this._openId = 0;
        }
        if (this._powerChangedId) {
            this._powerSwitch.disconnect(this._powerChangedId);
            this._powerChangedId = 0;
        }
        if (this._dimChangedId) {
            this._dimSlider.disconnect(this._dimChangedId);
            this._dimChangedId = 0;
        }
        super.destroy();
    }
});

export default class WizControlExtension extends Extension {
    enable() {
        this._indicator = new WizIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
