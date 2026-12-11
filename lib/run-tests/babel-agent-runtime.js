var vm = require("vm");
var fs = require("fs");

var $262 = {
  global: Function("return this")(),
  createRealm: function createRealm(options) {
    options = options || {};
    options.globals = options.globals || {};
    context = {
      console: console,
      require: require,
      exports: exports,
      gc: gc,
    };

    for (var glob in options.globals) {
      context[glob] = options.globals[glob];
    }

    var context = vm.createContext(context);
    for (var i = 0; i < this.polyfills.length; i++) {
      vm.runInContext(this.polyfills[i], context);
    }
    vm.runInContext(this.source, context);
    // On Node.js 0.10, the global object of a context has no properties when
    // seen from outside of it, so the realm's `$262.global` would have no
    // builtins. Copy them to the sandbox, which the context writes its global
    // variables to, and use it as the global object instead.
    if (typeof context.$262.global.eval !== "function") {
      var names = vm.runInContext("Object.getOwnPropertyNames(this)", context);
      for (var j = 0; j < names.length; j++) {
        if (!Object.prototype.hasOwnProperty.call(context, names[j])) {
          context[names[j]] = vm.runInContext(names[j], context);
        }
      }
      context.$262.global = context;
    }
    context.$262.source = this.source;
    context.$262.context = context;

    context.$262.destroy = function() {
      if (options.destroy) {
        options.destroy();
      }
    };

    return context.$262;
  },
  evalScript: function evalScript(code) {
    try {
      if (this.context) {
        vm.runInContext(code, this.context, {
          displayErrors: false
        });
      } else {
        vm.runInESHostContext(code, {
          displayErrors: false
        });
      }

      return {
        type: "normal",
        value: undefined
      };
    } catch (e) {
      return {
        type: "throw",
        value: e
      };
    }
  },
  gc: function () {
    return gc();
  },
  getGlobal: function getGlobal(name) {
    return this.global[name];
  },
  setGlobal: function setGlobal(name, value) {
    this.global[name] = value;
  },
  destroy: function destroy() {
    /* noop */
  },
  IsHTMLDDA: function IsHTMLDDA() {
    return {};
  },
  source: $SOURCE,
  polyfills: $POLYFILLS,
};

