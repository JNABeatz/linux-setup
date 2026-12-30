import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

const API_BASE = 'http://127.0.0.1:8714';

function findLauncherPath() {
    const inPath = GLib.find_program_in_path('antelope-webui-launch');
    if (inPath)
        return inPath;
    const home = GLib.get_home_dir();
    const candidates = [
        GLib.build_filenamev([home, '.local', 'share', 'antelope-ctl', 'packaging', 'antelope-webui-launch']),
        GLib.build_filenamev([home, 'Antelope-Ctl', 'packaging', 'antelope-webui-launch']),
        GLib.build_filenamev([home, '.gemini', 'antigravity', 'scratch', 'Antelope-Ctl', 'packaging', 'antelope-webui-launch']),
    ];
    return candidates.find(p => GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE)) ?? null;
}

const SAMPLE_RATES = [
    [0, '32 kHz'],
    [1, '44.1 kHz'],
    [2, '48 kHz'],
    [3, '88.2 kHz'],
    [4, '96 kHz'],
    [5, '176.4 kHz'],
    [6, '192 kHz'],
];

const CLOCK_SOURCES = [
    [0, 'Internal'],
    [1, 'S/PDIF'],
    [2, 'USB'],
];

const GAIN_RANGES = {
    mic: [0, 65],
    line: [-6, 20],
    hiz: [0, 45],
};

function formatBusDb(raw) {
    const v = Math.max(0, Math.min(96, Math.round(raw)));
    if (v >= 96)
        return '-∞ dB';
    if (v === 0)
        return '0 dB';
    return `-${v} dB`;
}

function formatGainDb(db) {
    const v = Math.round(db);
    return v > 0 ? `+${v} dB` : `${v} dB`;
}

function modeKey(mode) {
    return String(mode ?? 'mic').toLowerCase();
}

const AntelopeIndicator = GObject.registerClass(
class AntelopeIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Antelope Control');

        this._extension = extension;
        this._session = new Soup.Session({timeout: 2});
        this._cancellable = new Gio.Cancellable();
        this._syncing = false;
        this._pollId = 0;
        this._fastPoll = false;
        this._refreshAfterCmdId = 0;
        this._debounceIds = new Map();
        this._serviceUp = false;
        this._lastState = null;

        this._busWidgets = new Map();
        this._chWidgets = new Map();
        this._srButtons = new Map();
        this._clkButtons = new Map();

        const box = new St.BoxLayout({
            style_class: 'antelope-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const iconFile = Gio.File.new_for_path(`${extension.path}/icons/antelope-symbolic.svg`);
        this._panelIcon = new St.Icon({
            gicon: new Gio.FileIcon({file: iconFile}),
            style_class: 'system-status-icon antelope-panel-icon-off',
            icon_size: 16,
        });
        this._panelLabel = new St.Label({
            text: 'Zen',
            style_class: 'antelope-panel-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this._panelIcon);
        box.add_child(this._panelLabel);
        this.add_child(box);

        this._buildMenu();

        this._pressId = this.connect('button-press-event', (_actor, event) => {
            if (event.get_button() === Clutter.BUTTON_MIDDLE) {
                const mon = this._lastState?.buses?.find(b => b.bus === 0);
                if (mon && this._lastState?.online) {
                    this._post('/api/bus-toggle', {bus: 0, param: 'mute', on: !mon.mute});
                } else {
                    this._refreshState();
                }
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._openId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            this._fastPoll = isOpen;
            this._restartPolling();
            if (isOpen)
                this._refreshState();
        });

        this._refreshState();
        this._restartPolling();
    }

    _restartPolling() {
        if (this._pollId) {
            GLib.Source.remove(this._pollId);
            this._pollId = 0;
        }
        const secs = this._fastPoll ? 2 : 10;
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, secs, () => {
            this._refreshState();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _buildMenu() {
        const subItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        this._subtitleLabel = new St.Label({
            text: 'Conectando con antelope-ctl...',
            style_class: 'antelope-subtitle',
        });
        subItem.add_child(this._subtitleLabel);
        this.menu.addMenuItem(subItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._addSectionTitle('SALIDAS');
        for (const [busId, label] of [[0, 'Monitor'], [1, 'Headphone 1'], [2, 'Headphone 2']])
            this._addBusStrip(busId, label);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._addSectionTitle('PREVIOS');
        for (const [chId, label] of [[0, 'Preamp 1'], [1, 'Preamp 2']])
            this._addChannelStrip(chId, label);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const clockMenu = new PopupMenu.PopupSubMenuMenuItem('Reloj y frecuencia');
        const srTitle = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        srTitle.add_child(new St.Label({text: 'FRECUENCIA DE MUESTREO', style_class: 'antelope-section-title'}));
        clockMenu.menu.addMenuItem(srTitle);

        const srItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const srRow = new St.BoxLayout({style_class: 'antelope-btn-row'});
        for (const [idx, label] of SAMPLE_RATES.slice(0, 4)) {
            const btn = this._makePill(label, () => this._post('/api/sample-rate', {value: idx}));
            this._srButtons.set(idx, btn);
            srRow.add_child(btn);
        }
        srItem.add_child(srRow);
        clockMenu.menu.addMenuItem(srItem);

        const srItem2 = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const srRow2 = new St.BoxLayout({style_class: 'antelope-btn-row'});
        for (const [idx, label] of SAMPLE_RATES.slice(4)) {
            const btn = this._makePill(label, () => this._post('/api/sample-rate', {value: idx}));
            this._srButtons.set(idx, btn);
            srRow2.add_child(btn);
        }
        srItem2.add_child(srRow2);
        clockMenu.menu.addMenuItem(srItem2);

        const clkTitle = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        clkTitle.add_child(new St.Label({text: 'FUENTE DE RELOJ', style_class: 'antelope-section-title'}));
        clockMenu.menu.addMenuItem(clkTitle);

        const clkItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const clkRow = new St.BoxLayout({style_class: 'antelope-btn-row'});
        for (const [idx, label] of CLOCK_SOURCES) {
            const btn = this._makePill(label, () => this._post('/api/clock-source', {value: idx}));
            this._clkButtons.set(idx, btn);
            clkRow.add_child(btn);
        }
        clkItem.add_child(clkRow);
        clockMenu.menu.addMenuItem(clkItem);
        this.menu.addMenuItem(clockMenu);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this.menu.addAction('Actualizar estado', () => this._refreshState());
        this.menu.addAction('Abrir panel completo (WebUI)', () => this._openWebUi());
        this._serviceItem = this.menu.addAction('Iniciar servicio antelope-webui', () => this._toggleService());
    }

    _addSectionTitle(text) {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        item.add_child(new St.Label({text, style_class: 'antelope-section-title'}));
        this.menu.addMenuItem(item);
    }

    _makePill(label, onClick) {
        const btn = new St.Button({
            label,
            style_class: 'antelope-pill-btn',
            can_focus: true,
        });
        btn.connect('clicked', onClick);
        return btn;
    }

    _setPillClass(btn, activeClass, active, extraDisabled = false) {
        const classes = ['antelope-pill-btn'];
        if (active && activeClass)
            classes.push(activeClass);
        if (extraDisabled)
            classes.push('antelope-pill-disabled');
        btn.style_class = classes.join(' ');
        btn.reactive = !extraDisabled;
    }

    _addBusStrip(busId, label) {
        const headerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const headerRow = new St.BoxLayout({style_class: 'antelope-strip-header', x_expand: true});
        const nameLabel = new St.Label({text: label, style_class: 'antelope-strip-name', x_expand: true});
        const valueLabel = new St.Label({text: '—', style_class: 'antelope-strip-value'});
        headerRow.add_child(nameLabel);
        headerRow.add_child(valueLabel);
        headerItem.add_child(headerRow);
        this.menu.addMenuItem(headerItem);

        const sliderItem = new PopupMenu.PopupBaseMenuItem({activate: false});
        const sliderRow = new St.BoxLayout({
            style_class: 'antelope-slider-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = new St.Icon({
            icon_name: busId === 0 ? 'audio-speakers-symbolic' : 'audio-headphones-symbolic',
            style_class: 'popup-menu-icon',
            icon_size: 16,
        });
        const slider = new Slider(0.5);
        slider.x_expand = true;
        const muteBtn = this._makePill('Mute', () => {
            const cur = this._busWidgets.get(busId)?.mute ?? false;
            this._post('/api/bus-toggle', {bus: busId, param: 'mute', on: !cur});
        });
        const dimBtn = this._makePill('Dim', () => {
            const cur = this._busWidgets.get(busId)?.dim ?? false;
            this._post('/api/bus-toggle', {bus: busId, param: 'dim', on: !cur});
        });

        slider.connect('notify::value', () => {
            const atten = Math.max(0, Math.min(96, Math.round((1 - slider.value) * 96)));
            valueLabel.text = formatBusDb(atten);
            if (this._syncing)
                return;
            this._debounced(`bus-${busId}`, 90, () => {
                this._post('/api/bus', {bus: busId, level: atten}, false);
            });
        });

        sliderRow.add_child(icon);
        sliderRow.add_child(slider);
        sliderRow.add_child(muteBtn);
        sliderRow.add_child(dimBtn);
        sliderItem.add_child(sliderRow);
        this.menu.addMenuItem(sliderItem);

        this._busWidgets.set(busId, {slider, valueLabel, muteBtn, dimBtn, mute: false, dim: false});
    }

    _addChannelStrip(chId, label) {
        const headerItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const headerRow = new St.BoxLayout({style_class: 'antelope-strip-header', x_expand: true});
        const nameLabel = new St.Label({text: label, style_class: 'antelope-strip-name', x_expand: true});
        const valueLabel = new St.Label({text: '—', style_class: 'antelope-strip-value'});
        headerRow.add_child(nameLabel);
        headerRow.add_child(valueLabel);
        headerItem.add_child(headerRow);
        this.menu.addMenuItem(headerItem);

        const sliderItem = new PopupMenu.PopupBaseMenuItem({activate: false});
        const sliderRow = new St.BoxLayout({
            style_class: 'antelope-slider-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = new St.Icon({
            icon_name: 'audio-input-microphone-symbolic',
            style_class: 'popup-menu-icon',
            icon_size: 16,
        });
        const slider = new Slider(0);
        slider.x_expand = true;
        sliderRow.add_child(icon);
        sliderRow.add_child(slider);
        sliderItem.add_child(sliderRow);
        this.menu.addMenuItem(sliderItem);

        const btnItem = new PopupMenu.PopupBaseMenuItem({reactive: false, activate: false, can_focus: false});
        const btnRow = new St.BoxLayout({style_class: 'antelope-btn-row'});
        const modeBtns = new Map();
        for (const [key, mlabel] of [['mic', 'Mic'], ['line', 'Line'], ['hiz', 'HiZ']]) {
            const btn = this._makePill(mlabel, () => {
                this._post('/api/mode', {channel: chId, mode: key});
            });
            modeBtns.set(key, btn);
            btnRow.add_child(btn);
        }
        const phantomBtn = this._makePill('48V', () => {
            const w = this._chWidgets.get(chId);
            if (!w || w.mode !== 'mic')
                return;
            this._post('/api/toggle', {channel: chId, param: 'phantom', on: !w.phantom});
        });
        const phaseBtn = this._makePill('Ø', () => {
            const w = this._chWidgets.get(chId);
            if (!w)
                return;
            this._post('/api/toggle', {channel: chId, param: 'phase_invert', on: !w.phase});
        });
        btnRow.add_child(phantomBtn);
        btnRow.add_child(phaseBtn);
        btnItem.add_child(btnRow);
        this.menu.addMenuItem(btnItem);

        slider.connect('notify::value', () => {
            const w = this._chWidgets.get(chId);
            const [lo, hi] = GAIN_RANGES[w?.mode ?? 'mic'] ?? GAIN_RANGES.mic;
            const db = Math.max(lo, Math.min(hi, Math.round(lo + slider.value * (hi - lo))));
            valueLabel.text = formatGainDb(db);
            if (this._syncing)
                return;
            this._debounced(`gain-${chId}`, 90, () => {
                this._post('/api/gain', {channel: chId, db}, false);
            });
        });

        this._chWidgets.set(chId, {
            slider, valueLabel, modeBtns, phantomBtn, phaseBtn,
            mode: 'mic', phantom: false, phase: false,
        });
    }

    _debounced(key, ms, fn) {
        const old = this._debounceIds.get(key);
        if (old)
            GLib.Source.remove(old);
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._debounceIds.delete(key);
            fn();
            return GLib.SOURCE_REMOVE;
        });
        this._debounceIds.set(key, id);
    }

    _refreshState() {
        const msg = Soup.Message.new('GET', `${API_BASE}/api/state`);
        this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (sess, res) => {
            try {
                const bytes = sess.send_and_read_finish(res);
                if (msg.status_code !== 200) {
                    this._setOffline(false, `HTTP ${msg.status_code}`);
                    return;
                }
                const text = new TextDecoder().decode(bytes.get_data());
                const state = JSON.parse(text);
                this._serviceUp = true;
                this._serviceItem.label.text = 'Detener servicio antelope-webui';
                this._applyState(state);
            } catch (err) {
                if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    this._setOffline(false, 'Servicio antelope-webui detenido');
            }
        });
    }

    _post(path, payload, refreshSoon = true) {
        const msg = Soup.Message.new('POST', `${API_BASE}${path}`);
        const body = new TextEncoder().encode(JSON.stringify(payload));
        msg.set_request_body_from_bytes('application/json', new GLib.Bytes(body));
        this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (sess, res) => {
            try {
                sess.send_and_read_finish(res);
                if (refreshSoon) {
                    if (this._refreshAfterCmdId)
                        GLib.Source.remove(this._refreshAfterCmdId);
                    this._refreshAfterCmdId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
                        this._refreshAfterCmdId = 0;
                        this._refreshState();
                        return GLib.SOURCE_REMOVE;
                    });
                }
            } catch (err) {
                if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    this._setOffline(false, 'Sin conexión con antelope-webui');
            }
        });
    }

    _setOffline(serviceUp, message) {
        this._serviceUp = serviceUp;
        this._lastState = null;
        this._panelIcon.style_class = 'system-status-icon antelope-panel-icon-off';
        this._panelLabel.text = 'OFF';
        this._subtitleLabel.text = message;
        this._serviceItem.label.text = serviceUp
            ? 'Detener servicio antelope-webui'
            : 'Iniciar servicio antelope-webui';
    }

    _applyState(state) {
        this._lastState = state;
        if (!state.online) {
            this._setOffline(true, 'Zen Go desconectada');
            return;
        }

        const srMap = new Map(SAMPLE_RATES);
        const clkMap = new Map(CLOCK_SOURCES);
        const srText = srMap.get(state.sample_rate_idx) ?? `#${state.sample_rate_idx}`;
        const clkText = clkMap.get(state.clock_source_idx) ?? `#${state.clock_source_idx}`;
        this._subtitleLabel.text = `Zen Go Synergy Core · ${srText} · ${clkText}`;

        const mon = state.buses?.find(b => b.bus === 0);
        if (mon) {
            if (mon.mute) {
                this._panelIcon.style_class = 'system-status-icon antelope-panel-icon-mute';
                this._panelLabel.text = 'MUTE';
            } else if (mon.dim) {
                this._panelIcon.style_class = 'system-status-icon antelope-panel-icon-dim';
                this._panelLabel.text = `DIM ${formatBusDb(mon.level).replace(' dB', '')}`;
            } else {
                this._panelIcon.style_class = 'system-status-icon antelope-panel-icon-on';
                this._panelLabel.text = formatBusDb(mon.level);
            }
        }

        this._syncing = true;
        try {
            for (const b of state.buses ?? []) {
                const w = this._busWidgets.get(b.bus);
                if (!w)
                    continue;
                w.mute = Boolean(b.mute);
                w.dim = Boolean(b.dim);
                if (!this._debounceIds.has(`bus-${b.bus}`)) {
                    const level = Math.max(0, Math.min(96, Number(b.level) || 0));
                    w.slider.value = (96 - level) / 96;
                    w.valueLabel.text = formatBusDb(level);
                }
                this._setPillClass(w.muteBtn, 'antelope-pill-mute', w.mute);
                this._setPillClass(w.dimBtn, 'antelope-pill-dim', w.dim);
            }

            for (const ch of state.channels ?? []) {
                const w = this._chWidgets.get(ch.ch);
                if (!w)
                    continue;
                w.mode = modeKey(ch.mode);
                w.phantom = Boolean(ch.phantom);
                w.phase = Boolean(ch.phase_invert);
                const [lo, hi] = GAIN_RANGES[w.mode] ?? GAIN_RANGES.mic;
                if (!this._debounceIds.has(`gain-${ch.ch}`)) {
                    const db = Math.max(lo, Math.min(hi, Number(ch.gain) || 0));
                    w.slider.value = (db - lo) / (hi - lo);
                    w.valueLabel.text = formatGainDb(db);
                }
                for (const [mkey, btn] of w.modeBtns)
                    this._setPillClass(btn, 'antelope-pill-active', mkey === w.mode);
                this._setPillClass(w.phantomBtn, 'antelope-pill-phantom', w.phantom, w.mode !== 'mic');
                this._setPillClass(w.phaseBtn, 'antelope-pill-phase', w.phase);
            }

            for (const [idx, btn] of this._srButtons)
                this._setPillClass(btn, 'antelope-pill-active', idx === state.sample_rate_idx);
            for (const [idx, btn] of this._clkButtons)
                this._setPillClass(btn, 'antelope-pill-active', idx === state.clock_source_idx);
        } finally {
            this._syncing = false;
        }
    }

    _openWebUi() {
        try {
            const launcher = findLauncherPath();
            if (this._serviceUp) {
                Gio.AppInfo.launch_default_for_uri(API_BASE, null);
            } else if (launcher) {
                Gio.Subprocess.new([launcher], Gio.SubprocessFlags.NONE);
            } else {
                Gio.AppInfo.launch_default_for_uri(API_BASE, null);
            }
        } catch (err) {
            logError(err, 'Failed to open Antelope WebUI');
        }
    }

    _toggleService() {
        const action = this._serviceUp ? 'stop' : 'start';
        try {
            const proc = Gio.Subprocess.new(
                ['systemctl', '--user', action, 'antelope-webui'],
                Gio.SubprocessFlags.NONE
            );
            proc.wait_async(this._cancellable, () => {
                if (this._refreshAfterCmdId)
                    GLib.Source.remove(this._refreshAfterCmdId);
                this._refreshAfterCmdId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, action === 'start' ? 1200 : 300, () => {
                    this._refreshAfterCmdId = 0;
                    this._refreshState();
                    return GLib.SOURCE_REMOVE;
                });
            });
        } catch (err) {
            logError(err, 'Failed to toggle antelope-webui service');
        }
    }

    destroy() {
        for (const id of this._debounceIds.values())
            GLib.Source.remove(id);
        this._debounceIds.clear();
        if (this._refreshAfterCmdId) {
            GLib.Source.remove(this._refreshAfterCmdId);
            this._refreshAfterCmdId = 0;
        }
        if (this._pollId) {
            GLib.Source.remove(this._pollId);
            this._pollId = 0;
        }
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._session) {
            this._session.abort();
            this._session = null;
        }
        if (this._pressId) {
            this.disconnect(this._pressId);
            this._pressId = 0;
        }
        if (this._openId) {
            this.menu.disconnect(this._openId);
            this._openId = 0;
        }
        super.destroy();
    }
});

export default class AntelopeControlExtension extends Extension {
    _placeLeftOfWiz() {
        if (this._repositioning || !this._indicator)
            return;
        const rightBox = Main.panel._rightBox;
        const wiz = Main.panel.statusArea['wiz-control@jnabeatz.local'];
        const antContainer = this._indicator.container;
        const wizContainer = wiz?.container;
        if (!rightBox || !antContainer || !wizContainer)
            return;
        if (antContainer.get_parent() !== rightBox || wizContainer.get_parent() !== rightBox)
            return;
        const children = rightBox.get_children();
        const antIdx = children.indexOf(antContainer);
        const wizIdx = children.indexOf(wizContainer);
        if (antIdx === -1 || wizIdx === -1 || antIdx === wizIdx - 1)
            return;
        this._repositioning = true;
        try {
            rightBox.set_child_below_sibling(antContainer, wizContainer);
        } finally {
            this._repositioning = false;
        }
    }

    enable() {
        this._repositioning = false;
        this._indicator = new AntelopeIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');
        this._placeLeftOfWiz();
        this._childAddedId = Main.panel._rightBox.connect('child-added', () => {
            this._placeLeftOfWiz();
        });
    }

    disable() {
        if (this._childAddedId) {
            Main.panel._rightBox.disconnect(this._childAddedId);
            this._childAddedId = 0;
        }
        this._indicator?.destroy();
        this._indicator = null;
    }
}
