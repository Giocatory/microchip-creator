/** Модель программируемой платы; состояние конкретного запуска хранит MicrocontrollerVM. */
export class Microcontroller {
  constructor({ id, name = "Microcontroller", program = "", firmware = "", digitalPins = ["D2", "D3", "D4", "D5"] }) {
    if (!id) throw new TypeError("Microcontroller: необходим id.");
    this.id = id;
    this.name = name;
    this.program = String(program ?? "");
    this.firmware = String(firmware ?? "");
    this.digitalPins = [...digitalPins];
    this.pinModes = new Map();
    this.outputs = new Map();
  }

  setProgram(source) {
    this.program = String(source ?? "");
  }

  upload(source = this.program) {
    this.firmware = String(source ?? "");
    return this.firmware;
  }

  toJSON() {
    return {
      id: this.id,
      name: this.name,
      program: this.program,
      firmware: this.firmware,
      digitalPins: [...this.digitalPins]
    };
  }
}
